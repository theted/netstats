// Package flows aggregates captured packets per remote host into smoothed byte rates.
package flows

import (
	"container/heap"
	"math"
	"net/netip"
	"sort"
	"sync"
	"time"

	"netstats/internal/capture"
)

// Tau is the time constant of the rate smoothing. A burst shows up within a tick and fades over a
// few seconds, which is about how long a pulse takes to cross the globe.
const Tau = 1500 * time.Millisecond

// Flow is everything known about traffic with one remote host.
type Flow struct {
	Remote    netip.Addr
	Proto     capture.Proto
	Port      uint16 // the service port: whichever end looks less ephemeral
	LocalPort uint16 // this machine's end, for finding the owning process
	FirstSeen time.Time
	LastSeen  time.Time
	TotalUp   uint64
	TotalDown uint64
	RateUp    float64       // bytes per second, smoothed
	RateDown  float64       // bytes per second, smoothed
	TickUp    uint64        // bytes sent in the interval the latest Tick closed
	TickDown  uint64        // bytes received in the interval the latest Tick closed
	RTT       time.Duration // TCP handshake round trip; zero until one has been seen

	pendingUp   uint64
	pendingDown uint64
	synSent     map[uint16]time.Time // local port → when our SYN left
}

// Table holds the live flows. It is safe for concurrent use.
type Table struct {
	mu    sync.Mutex
	flows map[netip.Addr]*Flow
	idle  time.Duration
	max   int    // most flows kept; 0 means no limit
	evict uint64 // flows dropped to stay under max
}

// DefaultMax is the flow cap used by main when none is configured.
const DefaultMax = 10000

// New returns a table that forgets a host once it has been quiet for idle.
func New(idle time.Duration) *Table {
	return &Table{flows: make(map[netip.Addr]*Flow), idle: idle}
}

// SetMax caps the table at n flows (0 removes the cap). Past the cap the least recently seen flows
// are evicted, so a flood of spoofed sources cannot grow memory without bound.
func (t *Table) SetMax(n int) {
	t.mu.Lock()
	t.max = n
	t.mu.Unlock()
}

// Evictions reports how many flows were dropped because the table was full.
func (t *Table) Evictions() uint64 {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.evict
}

// makeRoom drops the least recently seen tenth of the table (at least one flow). Evicting in batches
// keeps a flood amortised, and a bounded max-heap picks the oldest k in O(n log k) with no full sort.
func (t *Table) makeRoom() {
	k := max(1, t.max/10)
	h := &oldest{}
	for ip, f := range t.flows {
		switch {
		case h.Len() < k:
			heap.Push(h, evictee{ip, f.LastSeen})
		case f.LastSeen.Before((*h)[0].seen):
			(*h)[0] = evictee{ip, f.LastSeen}
			heap.Fix(h, 0)
		}
	}
	for _, e := range *h {
		delete(t.flows, e.ip)
		t.evict++
	}
}

type evictee struct {
	ip   netip.Addr
	seen time.Time
}

// oldest is a max-heap on seen, so its root is the newest of the candidates and the first to be displaced.
type oldest []evictee

func (h oldest) Len() int           { return len(h) }
func (h oldest) Less(i, j int) bool { return h[i].seen.After(h[j].seen) }
func (h oldest) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *oldest) Push(x any)        { *h = append(*h, x.(evictee)) }
func (h *oldest) Pop() any {
	old := *h
	e := old[len(old)-1]
	*h = old[:len(old)-1]
	return e
}

// Add counts one packet. Packets to or from non-routable addresses are ignored.
func (t *Table) Add(p capture.Packet) {
	if !capture.Routable(p.Remote) {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()

	f := t.flows[p.Remote]
	if f == nil {
		if t.max > 0 && len(t.flows) >= t.max {
			t.makeRoom()
		}
		f = &Flow{Remote: p.Remote, FirstSeen: p.Time}
		t.flows[p.Remote] = f
	}
	f.LastSeen = p.Time
	// A packet without ports (a ping, a later fragment) says nothing about the service, so it only
	// names the protocol of a host that has no service yet.
	switch {
	case p.RemotePort != 0 && (p.LocalPort == 0 || p.RemotePort <= p.LocalPort):
		f.Proto, f.Port, f.LocalPort = p.Proto, p.RemotePort, p.LocalPort
	case p.LocalPort != 0:
		f.Proto, f.Port, f.LocalPort = p.Proto, p.LocalPort, p.LocalPort
	case f.Port == 0:
		f.Proto = p.Proto
	}

	n := uint64(p.Len)
	if p.Dir == capture.Up {
		f.TotalUp += n
		f.pendingUp += n
	} else {
		f.TotalDown += n
		f.pendingDown += n
	}

	if p.Proto != capture.ProtoTCP || !p.SYN {
		return
	}
	switch {
	case p.Dir == capture.Up && !p.ACK:
		if f.synSent == nil {
			f.synSent = make(map[uint16]time.Time)
		}
		f.synSent[p.LocalPort] = p.Time
	case p.Dir == capture.Down && p.ACK:
		sent, ok := f.synSent[p.LocalPort]
		if !ok {
			return
		}
		delete(f.synSent, p.LocalPort)
		sample := p.Time.Sub(sent)
		if f.RTT == 0 {
			f.RTT = sample
		} else {
			f.RTT = (f.RTT*4 + sample) / 5
		}
	}
}

// Tick folds the bytes counted since the previous tick into the smoothed rates and drops hosts that
// have gone quiet. Call it on a steady interval of dt.
func (t *Table) Tick(now time.Time, dt time.Duration) {
	alpha := 1 - math.Exp(-dt.Seconds()/Tau.Seconds())
	t.mu.Lock()
	defer t.mu.Unlock()
	for ip, f := range t.flows {
		if now.Sub(f.LastSeen) > t.idle {
			delete(t.flows, ip)
			continue
		}
		f.RateUp += alpha * (float64(f.pendingUp)/dt.Seconds() - f.RateUp)
		f.RateDown += alpha * (float64(f.pendingDown)/dt.Seconds() - f.RateDown)
		f.TickUp, f.TickDown = f.pendingUp, f.pendingDown
		f.pendingUp, f.pendingDown = 0, 0
		for port, sent := range f.synSent {
			if now.Sub(sent) > 10*time.Second {
				delete(f.synSent, port) // the handshake never completed
			}
		}
	}
}

// Snapshot returns a copy of every live flow, busiest first.
func (t *Table) Snapshot() []Flow {
	t.mu.Lock()
	out := make([]Flow, 0, len(t.flows))
	for _, f := range t.flows {
		c := *f
		c.synSent = nil
		out = append(out, c)
	}
	t.mu.Unlock()
	sort.Slice(out, func(i, j int) bool {
		return out[i].RateUp+out[i].RateDown > out[j].RateUp+out[j].RateDown
	})
	return out
}
