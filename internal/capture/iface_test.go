package capture

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

const (
	head4 = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
	wifi4 = "wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n"
	eth4  = "eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0\n"
	lan4  = "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n"
	// A VPN that covers everything with two halves, and leaves the default route alone.
	half4 = "tun0\t00000000\t0100080A\t0003\t0\t0\t0\t00000080\t0\t0\t0\n"
	// ip route add unreachable default metric 4278198272
	none4 = "*\t00000000\t00000000\t0201\t0\t0\t-16769024\t00000000\t0\t0\t0\n"

	zeros = "00000000000000000000000000000000"
	wifi6 = zeros + " 00 " + zeros + " 00 fe800000000000000000000000000001 00000258 00000001 00000000 00000003     wlan0\n"
	eth6  = zeros + " 00 " + zeros + " 00 fe800000000000000000000000000001 00000064 00000001 00000000 00000003     eth0\n"
	lan6  = "fd000000000000000000000000000000 08 " + zeros + " 00 " + zeros + " 00000001 00000001 00000000 00000001     br0\n"
	none6 = zeros + " 00 " + zeros + " 00 " + zeros + " ffffffff 00000001 00000000 00200200       lo\n"
)

func TestDefaultInterface(t *testing.T) {
	for name, c := range map[string]struct {
		table4, table6, want string
	}{
		"wireless":                          {head4 + wifi4 + lan4, none6, "wlan0"},
		"wired beats wireless":              {head4 + wifi4 + eth4 + lan4, none6, "eth0"},
		"IPv4 beats IPv6":                   {head4 + wifi4, eth6, "wlan0"},
		"IPv6 alone":                        {head4 + lan4, none6 + lan6 + wifi6, "wlan0"},
		"IPv6, wired beats wireless":        {head4, wifi6 + eth6, "eth0"},
		"unreachable beside a real one":     {head4 + none4 + wifi4, "", "wlan0"},
		"unreachable alone":                 {head4 + none4, none6, ""},
		"half the internet isn't all of it": {head4 + half4 + wifi4, "", "wlan0"},
		"no network":                        {head4 + lan4, none6 + lan6, ""},
		"a kernel without IPv6":             {head4 + wifi4, "-", "wlan0"},
		"no network and no IPv6":            {head4, "-", ""},
	} {
		dir := t.TempDir()
		path4, path6 := filepath.Join(dir, "route"), filepath.Join(dir, "ipv6_route")
		os.WriteFile(path4, []byte(c.table4), 0o600)
		if c.table6 != "-" {
			os.WriteFile(path6, []byte(c.table6), 0o600)
		}
		got, err := defaultInterface(path4, path6)
		if got != c.want || (c.want == "") != errors.Is(err, errNoRoute) {
			t.Errorf("%s: got %q, %v, want %q", name, got, err, c.want)
		}
	}
}
