package flows

import (
	"testing"
	"time"

	"netstats/internal/capture"
)

// A ping, or a later fragment, says nothing about which service the traffic with a host belongs to.
func TestPortlessPacketKeepsTheService(t *testing.T) {
	tab := New(30 * time.Second)
	now := time.Unix(1000, 0)
	tab.Add(pkt(now, capture.Down, 100))
	icmp := pkt(now, capture.Down, 84)
	icmp.Proto, icmp.LocalPort, icmp.RemotePort = capture.ProtoOther, 0, 0
	tab.Add(icmp)
	if f := tab.Snapshot()[0]; f.Proto != capture.ProtoTCP || f.Port != 443 || f.LocalPort != 50000 {
		t.Errorf("proto %v port %d local %d, want tcp 443 50000", f.Proto, f.Port, f.LocalPort)
	}
	if f := tab.Snapshot()[0]; f.TotalDown != 184 {
		t.Errorf("total %d, want 184", f.TotalDown)
	}
}
