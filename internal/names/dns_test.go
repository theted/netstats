package names

import (
	"net"
	"net/netip"
	"testing"
	"time"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"
)

var (
	client   = netip.MustParseAddrPort("10.0.0.5:40000")
	resolver = netip.MustParseAddrPort("10.0.0.2:53")
	stranger = netip.MustParseAddrPort("198.51.100.9:53")
	target   = netip.MustParseAddr("93.184.215.14")
	start    = time.Unix(1000, 0)
)

func msg(id uint16, name string, answer bool) *layers.DNS {
	m := &layers.DNS{ID: id, QR: answer, Questions: []layers.DNSQuestion{{Name: []byte(name)}}}
	if answer {
		m.Answers = []layers.DNSResourceRecord{{Type: layers.DNSTypeA, IP: net.ParseIP(target.String()).To4()}}
	}
	return m
}

func table() *Names {
	return New(func(ip netip.Addr) bool { return ip.IsPrivate() || ip.IsLoopback() })
}

func TestAnswerToOurQuestion(t *testing.T) {
	n := table()
	n.Message(client, resolver, msg(7, "Example.com", false), start)
	n.Message(resolver, client, msg(7, "example.com", true), start.Add(time.Millisecond))
	if got := n.Lookup(target); got != "example.com" {
		t.Fatalf("Lookup = %q", got)
	}
}

func TestUnaskedAnswersAreIgnored(t *testing.T) {
	for name, send := range map[string]func(n *Names){
		"nothing was asked": func(n *Names) {},
		"another sender": func(n *Names) {
			n.Message(client, resolver, msg(7, "a.test", false), start)
			n.Message(stranger, client, msg(7, "a.test", true), start)
		},
		"another id": func(n *Names) {
			n.Message(client, resolver, msg(7, "a.test", false), start)
			n.Message(resolver, client, msg(8, "a.test", true), start)
		},
		"another name": func(n *Names) {
			n.Message(client, resolver, msg(7, "a.test", false), start)
			n.Message(resolver, client, msg(7, "b.test", true), start)
		},
		"too late": func(n *Names) {
			n.Message(client, resolver, msg(7, "a.test", false), start)
			n.Message(resolver, client, msg(7, "a.test", true), start.Add(time.Minute))
		},
		"a stranger asked": func(n *Names) {
			from := netip.MustParseAddrPort("198.51.100.9:4000")
			n.Message(from, resolver, msg(7, "a.test", false), start)
			n.Message(resolver, from, msg(7, "a.test", true), start)
		},
	} {
		n := table()
		send(n)
		if name == "nothing was asked" {
			n.Message(stranger, client, msg(7, "a.test", true), start)
		}
		if got := n.Lookup(target); got != "" {
			t.Errorf("%s: learned %q", name, got)
		}
	}
}

func TestOnlyHostNamesAreKept(t *testing.T) {
	for _, bad := range []string{"two words", "a\u202eb.test", "a\nb"} {
		n := table()
		n.Message(client, resolver, msg(1, bad, false), start)
		n.Message(resolver, client, msg(1, bad, true), start)
		if got := n.Lookup(target); got != "" {
			t.Errorf("learned %q", got)
		}
	}
}

// The same exchange as frames off the wire.
func TestLearnsFromFrames(t *testing.T) {
	n := table()
	take, err := n.Frames(layers.LinkTypeEthernet)
	if err != nil {
		t.Fatal(err)
	}
	send := func(from, to netip.AddrPort, m *layers.DNS) {
		ip := &layers.IPv4{Version: 4, TTL: 64, Protocol: layers.IPProtocolUDP, SrcIP: from.Addr().AsSlice(), DstIP: to.Addr().AsSlice()}
		udp := &layers.UDP{SrcPort: layers.UDPPort(from.Port()), DstPort: layers.UDPPort(to.Port())}
		udp.SetNetworkLayerForChecksum(ip)
		eth := &layers.Ethernet{SrcMAC: net.HardwareAddr{2, 0, 0, 0, 0, 1}, DstMAC: net.HardwareAddr{2, 0, 0, 0, 0, 2}, EthernetType: layers.EthernetTypeIPv4}
		buf := gopacket.NewSerializeBuffer()
		if err := gopacket.SerializeLayers(buf, gopacket.SerializeOptions{FixLengths: true, ComputeChecksums: true}, eth, ip, udp, m); err != nil {
			t.Fatal(err)
		}
		take(buf.Bytes(), gopacket.CaptureInfo{Timestamp: start})
	}
	query := msg(3, "example.com", false)
	query.Questions[0].Type, query.Questions[0].Class = layers.DNSTypeA, layers.DNSClassIN
	answer := msg(3, "example.com", true)
	answer.Questions[0] = query.Questions[0]
	answer.Answers[0].Name, answer.Answers[0].Class = []byte("example.com"), layers.DNSClassIN
	send(client, resolver, query)
	send(resolver, client, answer)
	if got := n.Lookup(target); got != "example.com" {
		t.Fatalf("Lookup = %q", got)
	}
}
