// netstats captures this machine's traffic and streams it, per remote host and placed on the map,
// to a three.js globe in the browser.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"

	"netstats/internal/capture"
	"netstats/internal/flows"
	"netstats/internal/geo"
	"netstats/internal/names"
	"netstats/internal/procs"
	"netstats/internal/server"
	"netstats/internal/stats"
	"netstats/web"
)

func main() {
	var (
		iface   = flag.String("iface", "", "interface to capture on (default: follow the default route)")
		addr    = flag.String("addr", "127.0.0.1:7777", "address to serve the globe on")
		geoPath = flag.String("geo", "data/dbip-city-lite.mmdb", "DB-IP or MaxMind City database (.mmdb)")
		homeArg = flag.String("home", "", "this machine's location as lat,lon, or a public address to geolocate\n(default: geolocate a public address on an interface, else use the time zone)")
		webDir  = flag.String("web", "", "serve the frontend from `dir` (e.g. web/dist) instead of the copy built in, so a frontend change\nonly needs npm run build and a reload, not a rebuild and a new setcap grant")
		public  = flag.Bool("public", false, "for a page shown to strangers: identify hosts by an opaque id instead of their address,\nand leave out process names")
		tick    = flag.Duration("tick", 250*time.Millisecond, "how often to send a snapshot to the browser")
		maxFlow = flag.Int("max-flows", 300, "most hosts to send per snapshot; the quietest are left off")
		maxTab  = flag.Int("max-table-flows", envInt("NETSTATS_MAX_TABLE_FLOWS", flows.DefaultMax), "most hosts tracked at once; the least recently seen are evicted (env NETSTATS_MAX_TABLE_FLOWS; 0 means no limit)")
		viewers = flag.Int("max-viewers", 0, "most browsers to stream to at once; 0 means no limit")
		perAddr = flag.Int("max-viewers-per-client", 8, "with -public, most streams one client address may hold; 0 means no limit")
	)
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Without -iface the capture follows the default route, from Wi-Fi to cable and back.
	route := capture.DefaultInterface
	if *iface != "" {
		route = func() (string, error) { return *iface, nil }
	}
	checkCapture(*iface, route)

	db, err := geo.Open(*geoPath)
	if err != nil {
		log.Fatalf("opening %s: %v\nfetch it with scripts/fetch-geo.sh", *geoPath, err)
	}
	defer db.Close()

	var local atomic.Pointer[map[netip.Addr]bool]
	refreshLocal := func() {
		if set, err := capture.LocalAddrs(); err == nil {
			local.Store(&set)
		} else {
			log.Print(err)
		}
	}
	refreshLocal()
	if local.Load() == nil {
		log.Fatal("no local addresses")
	}
	isLocal := func(ip netip.Addr) bool { return (*local.Load())[ip] }

	home, from := resolveHome(*homeArg, db, *local.Load())
	log.Printf("home: %.2f, %.2f %s (%s)", home.Lat, home.Lon, home.City, from)

	hub := server.NewHub(*viewers)
	if *public {
		hub.Public(*perAddr)
	}
	table := flows.New(30 * time.Second)
	table.SetMax(*maxTab)

	// What the two captures are doing, for the page.
	var traffic, hostNames atomic.Pointer[capture.Status]
	traffic.Store(&capture.Status{})
	hostNames.Store(&capture.Status{})
	keep := capture.Keeper{
		What:  "traffic",
		Iface: route,
		Open: func(iface string) (capture.Source, error) {
			return capture.Open(iface, capture.Snaplen, "ip or ip6")
		},
		Frames: func(link layers.LinkType) (func([]byte, gopacket.CaptureInfo), error) {
			refreshLocal() // on another network this machine has another address
			dec, err := capture.NewDecoder(link, isLocal)
			if err != nil {
				return nil, err
			}
			return func(data []byte, ci gopacket.CaptureInfo) {
				if p, ok := dec.Decode(data, ci); ok {
					table.Add(p)
				}
			}, nil
		},
		Report: func(s capture.Status) {
			traffic.Store(&s)
			hub.SetCaptureDown(s.Down)
		},
	}
	go keep.Run(ctx)

	// Only answers to questions this machine (or a container or LAN client of it) asked are believed.
	nm := names.New(func(ip netip.Addr) bool { return isLocal(ip) || !capture.Routable(ip) })
	keepNames := capture.Keeper{
		What:  "host names",
		Iface: func() (string, error) { return "any", nil },
		Open: func(iface string) (capture.Source, error) {
			return capture.Open(iface, 4096, names.Filter)
		},
		Frames: nm.Frames,
		Report: func(s capture.Status) { hostNames.Store(&s) },
	}
	go keepNames.Run(ctx)

	var places locator = db
	if *public {
		places = coarse{db}
		if loc, ok := coarsen(home, true); ok {
			home = loc
		}
	}
	srcs := sources{db: places, names: nm, home: home, maxFlows: *maxFlow, public: *public, idFor: addrID}
	if *public {
		srcs.idFor = hashedIDs()
	} else {
		// In public mode this would only see its own container, and process names are nobody's business.
		srcs.procs = procs.New()
		go srcs.procs.Run(ctx, 2*time.Second)
	}
	tally := stats.New(time.Now(), home, places)
	statsEvery := max(1, int(time.Second / *tick)) // in ticks: about once a second
	go func() {
		t := time.NewTicker(*tick)
		defer t.Stop()
		prev, lastRefresh := time.Now(), time.Now()
		ticks := 0
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-t.C:
				if now.Sub(lastRefresh) > 10*time.Second {
					refreshLocal()
					lastRefresh = now
				}
				table.Tick(now, now.Sub(prev))
				prev = now
				live := table.Snapshot()
				tally.Record(live)
				snap := srcs.snapshot(now, live)
				doing := traffic.Load()
				snap.Capture = captureNow(*doing, *hostNames.Load(), *public)
				if ticks%statsEvery == 0 {
					tally.SetIface(doing.Iface)
					r := tally.Report()
					snap.Stats = &r
				}
				ticks++
				msg, err := json.Marshal(snap)
				if err != nil {
					log.Print(err)
					continue
				}
				hub.Publish(msg)
			}
		}
	}()

	static, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		log.Fatal(err)
	}
	if *webDir != "" {
		if _, err := os.Stat(filepath.Join(*webDir, "index.html")); err != nil {
			log.Fatalf("-web: %v", err)
		}
		static = os.DirFS(*webDir)
		log.Printf("serving the frontend from %s", *webDir)
	}
	handler := server.Handler(hub, static)
	if !*public {
		host, _, _ := net.SplitHostPort(*addr)
		self, _ := os.Hostname()
		names := []string{host, self}
		if self != "" {
			names = append(names, self+".local")
		}
		handler = server.LocalOnly(handler, names...)
	}
	srv := &http.Server{
		Addr:    *addr,
		Handler: handler,
		// No WriteTimeout: the event stream lasts as long as the page is open, and sets its own.
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    16 << 10,
		// Event streams never end on their own; deriving them from ctx lets Shutdown finish.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(shutdown)
	}()

	log.Printf("serving http://%s", *addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// resolveHome decides where this machine is: the -home flag, else the location of a public address
// on one of its interfaces (a global IPv6 address usually is one), else its time zone's city.
func resolveHome(arg string, db *geo.DB, local map[netip.Addr]bool) (geo.Location, string) {
	// A server behind NAT, such as an EC2 instance, has no public address on any interface, so it is
	// told its address instead.
	if ip, err := netip.ParseAddr(arg); err == nil {
		loc, ok := db.Lookup(ip)
		if !ok {
			log.Fatalf("-home: %s is not in the geo database", ip)
		}
		return loc, "geolocated -home " + ip.String()
	}
	if arg != "" {
		loc, err := geo.ParseLatLon(arg)
		if err != nil {
			log.Fatalf("-home: %v", err)
		}
		return loc, "-home"
	}
	var public []netip.Addr
	for ip := range local {
		if capture.Routable(ip) {
			public = append(public, ip)
		}
	}
	sort.Slice(public, func(i, j int) bool { return public[i].Less(public[j]) })
	for _, ip := range public {
		if loc, ok := db.Lookup(ip); ok {
			return loc, "geolocated " + ip.String()
		}
	}
	if loc, ok := geo.FromTimeZone(); ok {
		return loc, "time zone"
	}
	return geo.Location{}, "unknown; pass -home lat,lon"
}

// checkCapture tries a capture before anything else, and stops the program when it can never work:
// for want of rights, or because there is no such interface as the one asked for. Anything else may
// pass, as when a laptop starts without a network.
func checkCapture(asked string, route func() (string, error)) {
	iface, err := route()
	if err != nil {
		iface = "any" // there is no telling where it will be, but the rights needed are the same
	}
	src, err := capture.Open(iface, capture.Snaplen, "")
	if err == nil {
		src.Close()
		return
	}
	msg := err.Error()
	if strings.Contains(msg, "ermission") || strings.Contains(msg, "not permitted") {
		exe, _ := os.Executable()
		fmt.Fprintf(os.Stderr, "cannot capture on %s: %v\n\n"+
			"Packet capture needs two capabilities. Grant them to the binary (again after every rebuild):\n\n"+
			"  sudo setcap cap_net_raw,cap_net_admin+ep %s\n\n"+
			"or run `make run`, which does it for you.\n", iface, err, exe)
		os.Exit(1)
	}
	if asked != "" {
		log.Fatalf("cannot capture on %s: %v", iface, err)
	}
}

// envInt reads an integer from the environment, falling back to def when unset or invalid.
func envInt(name string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(name)); err == nil {
		return v
	}
	return def
}
