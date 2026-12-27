package capture

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
)

// errNoRoute is returned while the machine has no way out: no cable, no Wi-Fi, or still waking up.
var errNoRoute = errors.New("no default route")

// DefaultInterface returns the interface that carries the default route: IPv4's, or IPv6's on a
// network without IPv4. With several, as when wired and wireless are both up, the lowest metric wins.
func DefaultInterface() (string, error) {
	return defaultInterface("/proc/net/route", "/proc/net/ipv6_route")
}

func defaultInterface(table4, table6 string) (string, error) {
	for _, t := range []struct {
		path  string
		parse func(io.Reader) (string, error)
	}{{table4, parseRoute4}, {table6, parseRoute6}} {
		f, err := os.Open(t.path)
		if errors.Is(err, fs.ErrNotExist) {
			continue // a kernel without this protocol
		}
		if err != nil {
			return "", err
		}
		iface, err := t.parse(f)
		f.Close()
		if !errors.Is(err, errNoRoute) {
			return iface, err
		}
	}
	return "", errNoRoute
}

// Flags of a route in /proc, from linux/route.h.
const (
	routeUp     = 0x0001
	routeReject = 0x0200 // "unreachable" and "blackhole" routes, which carry nothing
)

// parseRoute4 finds the default route in /proc/net/route: a header line, then one line per route of
// the columns Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT.
func parseRoute4(r io.Reader) (string, error) {
	return parseRoutes(r, func(cols []string) (iface, flags, metric string, base int, ok bool) {
		if len(cols) < 8 || cols[1] != "00000000" || cols[7] != "00000000" {
			return
		}
		return cols[0], cols[3], cols[6], 10, true
	})
}

// parseRoute6 finds the default route in /proc/net/ipv6_route: one line per route of the columns
// destination, its prefix length, source, its prefix length, next hop, metric, reference count, use,
// flags and interface, the numbers in hex.
func parseRoute6(r io.Reader) (string, error) {
	return parseRoutes(r, func(cols []string) (iface, flags, metric string, base int, ok bool) {
		if len(cols) < 10 || cols[1] != "00" || strings.Trim(cols[0], "0") != "" {
			return
		}
		return cols[9], cols[8], cols[5], 16, true
	})
}

// parseRoutes returns the interface of the default route with the lowest metric. read picks what is
// needed out of a line's columns, and reports false for a line that isn't a default route.
func parseRoutes(r io.Reader, read func(cols []string) (iface, flags, metric string, base int, ok bool)) (string, error) {
	best, bestMetric := "", uint32(0)
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		iface, flags, metric, base, ok := read(strings.Fields(sc.Text()))
		if !ok || iface == "lo" {
			continue
		}
		f, err := strconv.ParseUint(flags, 16, 32)
		if err != nil || f&routeUp == 0 || f&routeReject != 0 {
			continue
		}
		// Metrics are unsigned, but the IPv4 table prints the largest of them as negative numbers.
		m, err := strconv.ParseInt(metric, base, 64)
		if err != nil {
			continue
		}
		if best == "" || uint32(m) < bestMetric {
			best, bestMetric = iface, uint32(m)
		}
	}
	if err := sc.Err(); err != nil {
		return "", err
	}
	if best == "" {
		return "", errNoRoute
	}
	return best, nil
}

// LocalAddrs returns every address assigned to any interface on this machine. IPv6 privacy
// addresses rotate and DHCP leases change, so callers should refresh it now and then.
func LocalAddrs() (map[netip.Addr]bool, error) {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return nil, fmt.Errorf("listing interface addresses: %w", err)
	}
	set := make(map[netip.Addr]bool, len(addrs))
	for _, a := range addrs {
		ipn, ok := a.(*net.IPNet)
		if !ok {
			continue
		}
		if ip, ok := netip.AddrFromSlice(ipn.IP); ok {
			set[ip.Unmap()] = true
		}
	}
	return set, nil
}

// Routable reports whether an address belongs to the public internet, as opposed to this machine,
// the LAN, a docker bridge, a CGNAT/tailnet range or a multicast group. Only routable addresses
// can be put on a map.
func Routable(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsValid() &&
		ip.IsGlobalUnicast() &&
		!ip.IsPrivate() &&
		!cgnat.Contains(ip)
}

var cgnat = netip.MustParsePrefix("100.64.0.0/10")
