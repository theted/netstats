// Package names learns host names by watching DNS answers go past, so an address can be labelled
// with the name an application actually asked for rather than a reverse-DNS PTR record.
package names

import (
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"

	"netstats/internal/capture"
)

// Filter selects DNS queries and responses. Sniffing the "any" device sees both the upstream
// traffic on the uplink and systemd-resolved's stub on lo, so cached lookups are learned too.
const Filter = "udp port 53"

const (
	// limit bounds the table of names; it is simply cleared when full.
	limit = 50000
	// pendingLimit bounds the questions awaiting an answer, and answerWait how long one waits.
	pendingLimit = 4096
	answerWait   = 10 * time.Second
)

// Names maps addresses to the name last resolved to them. It is safe for concurrent use.
type Names struct {
	mu      sync.RWMutex
	m       map[netip.Addr]string
	ours    func(netip.Addr) bool // whose questions count
	pending map[question]asked    // used only by the sniffing goroutine
}

// question is what an answer has to match to be believed.
type question struct {
	client, server netip.AddrPort
	id             uint16
}

type asked struct {
	name string
	at   time.Time
}

// New returns an empty table that learns from answers to questions asked by addresses ours accepts.
func New(ours func(netip.Addr) bool) *Names {
	return &Names{m: make(map[netip.Addr]string), ours: ours, pending: make(map[question]asked)}
}

// Message takes one DNS message seen on the wire. Anyone on the internet can send this machine a
// packet from port 53 claiming any name for any address, so an answer is believed only when it
// matches a question seen going out: same two ends, same id, same name.
func (n *Names) Message(src, dst netip.AddrPort, msg *layers.DNS, at time.Time) {
	if len(msg.Questions) != 1 {
		return
	}
	name := string(msg.Questions[0].Name)
	if !msg.QR {
		if dst.Port() != 53 || !n.ours(src.Addr()) {
			return
		}
		if len(n.pending) >= pendingLimit {
			clear(n.pending)
		}
		n.pending[question{src, dst, msg.ID}] = asked{name, at}
		return
	}
	q := question{dst, src, msg.ID}
	a, ok := n.pending[q]
	if !ok || at.Sub(a.at) > answerWait || !strings.EqualFold(a.name, name) {
		return
	}
	delete(n.pending, q)
	n.observe(msg)
}

// Lookup returns the name last resolved to ip, or "".
func (n *Names) Lookup(ip netip.Addr) string {
	n.mu.RLock()
	defer n.mu.RUnlock()
	return n.m[ip]
}

// observe records the A and AAAA answers of a DNS response under the name in its question. The
// question is used rather than the answer's owner name because a CNAME chain ends at something like
// e1234.a.akamaiedge.net, and the name worth showing is the one that was asked for.
func (n *Names) observe(msg *layers.DNS) {
	name := strings.TrimSuffix(string(msg.Questions[0].Name), ".")
	if !hostName(name) {
		return
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, a := range msg.Answers {
		if a.Type != layers.DNSTypeA && a.Type != layers.DNSTypeAAAA {
			continue
		}
		ip, ok := netip.AddrFromSlice(a.IP)
		if !ok {
			continue
		}
		if len(n.m) >= limit {
			clear(n.m)
		}
		n.m[ip.Unmap()] = name
	}
}

// hostName reports whether s looks like a host name. The page shows these to people, so nothing
// else off the wire gets through: no spaces, control characters or direction overrides.
func hostName(s string) bool {
	if s == "" || len(s) > 253 {
		return false
	}
	for _, c := range []byte(s) {
		if !(c == '.' || c == '-' || c == '_' || '0' <= c && c <= '9' || 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z') {
			return false
		}
	}
	return true
}

// Sniff feeds every DNS message read from src into n. It returns when src is closed.
func Sniff(src *capture.Source, n *Names) error {
	link := src.LinkType()
	for {
		data, ci, err := src.Read()
		if err != nil {
			return err
		}
		n.frame(data, link, ci.Timestamp)
	}
}

// frame takes one captured frame and passes on the DNS message in it, if there is one.
func (n *Names) frame(data []byte, link gopacket.Decoder, at time.Time) {
	pkt := gopacket.NewPacket(data, link, gopacket.DecodeOptions{Lazy: true, NoCopy: true})
	msg, ok := pkt.Layer(layers.LayerTypeDNS).(*layers.DNS)
	if !ok {
		return
	}
	udp, ok := pkt.Layer(layers.LayerTypeUDP).(*layers.UDP)
	if !ok || pkt.NetworkLayer() == nil {
		return
	}
	from, to := pkt.NetworkLayer().NetworkFlow().Endpoints()
	a, ok1 := netip.AddrFromSlice(from.Raw())
	b, ok2 := netip.AddrFromSlice(to.Raw())
	if ok1 && ok2 {
		n.Message(netip.AddrPortFrom(a.Unmap(), uint16(udp.SrcPort)), netip.AddrPortFrom(b.Unmap(), uint16(udp.DstPort)), msg, at)
	}
}
