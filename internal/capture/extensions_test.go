package capture

import (
	"net"
	"net/netip"
	"testing"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"
)

// ports is a TCP header's first 14 bytes: 50000 → 443, SYN set.
var ports = []byte{0xc3, 0x50, 0x01, 0xbb, 0, 0, 0, 0, 0, 0, 0, 0, 0x50, 0x02}

func chain(parts ...[]byte) []byte {
	var out []byte
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func TestDecodeIPv6ExtensionHeaders(t *testing.T) {
	tcp := append(append([]byte{}, ports...), 0, 0, 0, 0, 0, 0)
	ext := func(next layers.IPProtocol) []byte { return []byte{byte(next), 0, 1, 4, 0, 0, 0, 0} }
	frag := func(next layers.IPProtocol, offset int) []byte {
		return []byte{byte(next), 0, byte(offset >> 5), byte(offset<<3) | 1, 0, 0, 0, 9}
	}
	for name, c := range map[string]struct {
		next    layers.IPProtocol
		payload []byte
		proto   Proto
		port    uint16
	}{
		"destination options":         {layers.IPProtocolIPv6Destination, chain(ext(layers.IPProtocolTCP), tcp), ProtoTCP, 443},
		"routing then options":        {layers.IPProtocolIPv6Routing, chain(ext(layers.IPProtocolIPv6Destination), ext(layers.IPProtocolTCP), tcp), ProtoTCP, 443},
		"first fragment":              {layers.IPProtocolIPv6Fragment, chain(frag(layers.IPProtocolTCP, 0), tcp), ProtoTCP, 443},
		"later fragment has no ports": {layers.IPProtocolIPv6Fragment, chain(frag(layers.IPProtocolTCP, 185), tcp), ProtoTCP, 0},
		"cut off in the chain":        {layers.IPProtocolIPv6Destination, []byte{6}, ProtoOther, 0},
	} {
		data := frame(t,
			&layers.IPv6{Version: 6, HopLimit: 64, NextHeader: c.next, SrcIP: local6.AsSlice(), DstIP: netip.MustParseAddr("2606:4700::1111").AsSlice()},
			gopacket.Payload(c.payload), 0)
		p, ok := decode(t, data)
		if !ok || p.Proto != c.proto || p.RemotePort != c.port {
			t.Errorf("%s: ok %v proto %v port %d, want %v %d", name, ok, p.Proto, p.RemotePort, c.proto, c.port)
		}
	}
}

func TestDecodeIPv4Fragments(t *testing.T) {
	for name, c := range map[string]struct {
		flags  layers.IPv4Flag
		offset uint16
		port   uint16
	}{
		"first": {layers.IPv4MoreFragments, 0, 443},
		"later": {0, 185, 0},
	} {
		data := frame(t,
			&layers.IPv4{Version: 4, TTL: 64, Flags: c.flags, FragOffset: c.offset, Protocol: layers.IPProtocolTCP, SrcIP: local4.AsSlice(), DstIP: net.IPv4(1, 1, 1, 1)},
			gopacket.Payload(ports), 0)
		p, ok := decode(t, data)
		if !ok || p.Proto != ProtoTCP || p.RemotePort != c.port {
			t.Errorf("%s fragment: ok %v proto %v port %d, want tcp %d", name, ok, p.Proto, p.RemotePort, c.port)
		}
	}
}
