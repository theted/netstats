package capture

import (
	"context"
	"encoding/binary"
	"errors"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"
)

// bench is a machine with made-up interfaces, for a Keeper to work on. Its clock is synctest's.
type bench struct {
	mu     sync.Mutex
	route  string           // the interface with the default route; "" for none
	broken map[string]error // why an interface can't be opened
	opened []string         // every attempt, as "interface @ seconds since the start"
	src    *fakeSource      // the capture open now
	frames []string         // every frame taken
	status []Status         // every report
	start  time.Time
}

type fakeSource struct {
	iface  string
	in     chan any // a frame as a string, or an error
	closed bool
}

func (s *fakeSource) LinkType() layers.LinkType { return layers.LinkTypeEthernet }
func (s *fakeSource) Close()                    { s.closed = true }
func (s *fakeSource) Read() ([]byte, gopacket.CaptureInfo, error) {
	select {
	case v := <-s.in:
		if err, ok := v.(error); ok {
			return nil, gopacket.CaptureInfo{}, err
		}
		return []byte(v.(string)), gopacket.CaptureInfo{}, nil
	case <-time.After(readWait):
		return nil, gopacket.CaptureInfo{}, ErrIdle
	}
}

// run hands play a running Keeper, and checks that it stops when told to.
func (b *bench) run(t *testing.T, play func()) {
	synctest.Test(t, func(t *testing.T) {
		b.start = time.Now()
		k := Keeper{
			What: "test",
			Iface: func() (string, error) {
				b.mu.Lock()
				defer b.mu.Unlock()
				if b.route == "" {
					return "", errNoRoute
				}
				return b.route, nil
			},
			Open: func(iface string) (Source, error) {
				b.mu.Lock()
				defer b.mu.Unlock()
				b.opened = append(b.opened, iface+" @ "+time.Since(b.start).Round(time.Second).String())
				if err := b.broken[iface]; err != nil {
					return nil, err
				}
				if b.src != nil && !b.src.closed {
					t.Errorf("opened %s with %s still open", iface, b.src.iface)
				}
				b.src = &fakeSource{iface: iface, in: make(chan any)}
				return b.src, nil
			},
			Frames: func(layers.LinkType) (func([]byte, gopacket.CaptureInfo), error) {
				return func(data []byte, _ gopacket.CaptureInfo) { b.set(func() { b.frames = append(b.frames, string(data)) }) }, nil
			},
			Report: func(s Status) { b.set(func() { b.status = append(b.status, s) }) },
		}
		ctx, stop := context.WithCancel(t.Context())
		done := make(chan struct{})
		go func() { k.Run(ctx); close(done) }()
		synctest.Wait()
		play()
		stop()
		<-done
		if b.src != nil && !b.src.closed {
			t.Errorf("%s left open", b.src.iface)
		}
	})
}

// set changes the machine while the Keeper is at work on it.
func (b *bench) set(change func()) {
	b.mu.Lock()
	defer b.mu.Unlock()
	change()
}

func (b *bench) last() (s Status) {
	b.set(func() { s = b.status[len(b.status)-1] })
	return s
}

func (b *bench) reports() (n int) {
	b.set(func() { n = len(b.status) })
	return n
}

// send gives the capture open now a frame, or an error.
func (b *bench) send(v any) {
	var src *fakeSource
	b.set(func() { src = b.src })
	src.in <- v
}

// wait lets the made-up clock run, and everything due by then happen.
func wait(d time.Duration) {
	time.Sleep(d)
	synctest.Wait()
}

func TestKeeperFollowsTheRoute(t *testing.T) {
	b := &bench{route: "wlan0"}
	b.run(t, func() {
		b.send("over the air")
		wait(time.Minute)
		b.set(func() { b.route = "eth0" })
		wait(3 * time.Second)
		b.send("over the wire")
		wait(time.Second)
		if s := b.last(); s.Iface != "eth0" || s.From != "wlan0" || s.Down != "" || s.Moved.Sub(b.start).Round(time.Second) != 62*time.Second {
			t.Errorf("status %+v", s)
		}
		// Between networks the capture stays put, and coming back to the same one starts nothing over.
		b.set(func() { b.route = "" })
		wait(time.Minute)
		b.set(func() { b.route = "eth0" })
		wait(time.Minute)
	})
	if want := []string{"wlan0 @ 0s", "eth0 @ 1m2s"}; !slices.Equal(b.opened, want) {
		t.Errorf("opened %v, want %v", b.opened, want)
	}
	if want := []string{"over the air", "over the wire"}; !slices.Equal(b.frames, want) {
		t.Errorf("took %v, want %v", b.frames, want)
	}
}

func TestKeeperStartsAgainWithGrowingPauses(t *testing.T) {
	b := &bench{route: "wlan0"}
	gone := errors.New("the interface disappeared")
	b.run(t, func() {
		b.set(func() { b.broken = map[string]error{"wlan0": errors.New("no such device")} })
		b.send(gone)
		synctest.Wait()
		if s := b.last(); s.Down != gone.Error() || s.Iface != "wlan0" {
			t.Errorf("after the failure: %+v", s)
		}
		wait(100 * time.Second)
		if s := b.last(); s.Down != "no such device" {
			t.Errorf("while it can't be opened: %+v", s)
		}
		if n := b.reports(); n != 3 { // capturing, disappeared, no such device
			t.Errorf("%d reports, want one per change", n)
		}
		b.set(func() { b.broken = nil })
		wait(30 * time.Second)
		if s := b.last(); s.Down != "" || s.From != "" {
			t.Errorf("once it is back: %+v", s)
		}
		b.send("alive")
		synctest.Wait()
	})
	want := []string{"wlan0 @ 0s", "wlan0 @ 1s", "wlan0 @ 3s", "wlan0 @ 7s", "wlan0 @ 15s", "wlan0 @ 31s", "wlan0 @ 1m1s", "wlan0 @ 1m31s", "wlan0 @ 2m1s"}
	if !slices.Equal(b.opened, want) {
		t.Errorf("opened %v, want %v", b.opened, want)
	}
	if !slices.Equal(b.frames, []string{"alive"}) {
		t.Errorf("took %v", b.frames)
	}
}

// A laptop that wakes up: its interface is gone at first, and then so is the wait.
func TestKeeperTriesAtOnceWhenTheNetworkIsBack(t *testing.T) {
	b := &bench{route: "wlan0"}
	b.run(t, func() {
		b.set(func() { b.broken = map[string]error{"wlan0": errors.New("that device is not up")} })
		b.set(func() { b.route = "" })
		b.send(errors.New("the interface disappeared"))
		wait(40 * time.Second) // the pauses are up to 30 s now
		b.set(func() { b.broken, b.route = nil, "wlan0" })
		wait(lookEvery)
		if s := b.last(); s.Down != "" {
			t.Errorf("still down %s after the network came back: %s", lookEvery, s.Down)
		}
	})
}

func TestKeeperWaitsForAFirstNetwork(t *testing.T) {
	b := &bench{}
	b.run(t, func() {
		if s := b.last(); s.Down != errNoRoute.Error() || s.Iface != "" {
			t.Errorf("with no network: %+v", s)
		}
		wait(time.Hour)
		b.set(func() { b.route = "eth0" })
		wait(lookEvery)
		if s := b.last(); s.Down != "" || s.Iface != "eth0" || s.From != "" {
			t.Errorf("with one: %+v", s)
		}
	})
	if len(b.opened) != 1 {
		t.Errorf("opened %v", b.opened)
	}
}

// A capture that fails as soon as it opens must not spin.
func TestKeeperDoesNotSpin(t *testing.T) {
	b := &bench{route: "tun0"}
	b.run(t, func() {
		for range 5 {
			b.send(errors.New("read error"))
			wait(longestPause)
		}
	})
	if n := len(b.opened); n > 6 {
		t.Errorf("%d attempts: %v", n, b.opened)
	}
}

// write makes a pcap file of the given link type.
func write(t *testing.T, link layers.LinkType, frames ...[]byte) string {
	t.Helper()
	le := binary.LittleEndian
	file := le.AppendUint32(nil, 0xa1b2c3d4)   // magic
	file = le.AppendUint32(file, 2|4<<16)      // version 2.4
	file = append(file, make([]byte, 8)...)    // time zone and accuracy, both unused
	file = le.AppendUint32(file, Snaplen)      // most bytes kept of a frame
	file = le.AppendUint32(file, uint32(link)) // link type
	for i, data := range frames {
		kept := data[:min(len(data), Snaplen)]
		file = le.AppendUint32(file, uint32(100+i)) // seconds
		file = le.AppendUint32(file, 0)             // microseconds
		file = le.AppendUint32(file, uint32(len(kept)))
		file = le.AppendUint32(file, uint32(len(data)))
		file = append(file, kept...)
	}
	path := filepath.Join(t.TempDir(), "made-up.pcap")
	if err := os.WriteFile(path, file, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// The same path a live capture takes, through libpcap itself: an Ethernet and then a VPN's link,
// which has no header of its own, each ending in an error as a file does.
func TestKeeperReadsWithLibpcap(t *testing.T) {
	syn := frame(t,
		&layers.IPv4{Version: 4, TTL: 64, Protocol: layers.IPProtocolTCP, SrcIP: local4.AsSlice(), DstIP: net.IPv4(1, 1, 1, 1)},
		&layers.TCP{SrcPort: 50000, DstPort: 443, SYN: true}, 0)
	arp := append([]byte{}, syn...)
	arp[12], arp[13] = 0x08, 0x06 // not IP, so the filter drops it
	files := map[string]string{
		"eth0": write(t, layers.LinkTypeEthernet, arp, syn),
		"wg0":  write(t, layers.LinkTypeRaw, syn[14:]),
	}
	ctx, stop := context.WithTimeout(t.Context(), 10*time.Second)
	defer stop()
	route := "eth0"
	var got []Packet
	k := Keeper{
		What:  "test",
		Iface: func() (string, error) { return route, nil },
		Open:  func(iface string) (Source, error) { return OpenFile(files[iface], "ip or ip6") },
		Frames: func(link layers.LinkType) (func([]byte, gopacket.CaptureInfo), error) {
			dec, err := NewDecoder(link, isLocal)
			if err != nil {
				return nil, err
			}
			return func(data []byte, ci gopacket.CaptureInfo) {
				if p, ok := dec.Decode(data, ci); ok {
					got = append(got, p)
				}
			}, nil
		},
	}
	for route = range files {
		got = nil
		k.capture(ctx, watch(ctx, k.Iface))
		if len(got) != 1 || got[0].Remote != netip.MustParseAddr("1.1.1.1") || got[0].RemotePort != 443 || got[0].Len != 40 {
			t.Errorf("%s: got %+v", route, got)
		}
	}
}
