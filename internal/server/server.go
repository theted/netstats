// Package server streams snapshots to browsers over Server-Sent Events and serves the frontend.
package server

import (
	"compress/gzip"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// Hub fans one stream of messages out to every connected client. A client that falls behind
// misses messages rather than slowing the others; each message is a full snapshot, so the next one
// catches it up.
type Hub struct {
	mu   sync.Mutex
	subs map[chan []byte]struct{}
	last []byte
	max  int

	perClient    int            // most streams per client address; 0 means no limit
	clients      map[string]int // streams open per client address
	writeTimeout time.Duration  // how long one write may stall before the viewer is dropped
	private      bool           // keep failure details out of /healthz

	healthMu sync.Mutex
	down     string // why capture is down; empty while healthy
}

// SetCaptureDown marks capture as failed with a reason, or healthy again when reason is empty.
func (h *Hub) SetCaptureDown(reason string) {
	h.healthMu.Lock()
	h.down = reason
	h.healthMu.Unlock()
}

func (h *Hub) captureDown() string {
	h.healthMu.Lock()
	defer h.healthMu.Unlock()
	return h.down
}

// writeTimeout is how long one write to a viewer may stall. A browser that has stopped reading would
// otherwise hold its place, and its memory, for as long as the connection stayed up.
const writeTimeout = 15 * time.Second

// NewHub returns a hub that streams to at most max clients at once; 0 means no limit.
func NewHub(max int) *Hub {
	return &Hub{subs: make(map[chan []byte]struct{}), max: max, clients: make(map[string]int), writeTimeout: writeTimeout}
}

// Public sets up a hub whose viewers are strangers: one client address may hold at most perClient
// streams (0 means no limit), so it can't take every place, and /healthz says only that capture is
// down, not why. Call it before serving.
func (h *Hub) Public(perClient int) {
	h.perClient = perClient
	h.private = true
}

// Publish sends msg to every client.
func (h *Hub) Publish(msg []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.last = msg
	for ch := range h.subs {
		select {
		case ch <- msg:
		default:
		}
	}
}

// subscribe reports false when the hub is full, or this client already holds its share.
func (h *Hub) subscribe(client string) (chan []byte, []byte, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.max > 0 && len(h.subs) >= h.max {
		return nil, nil, false
	}
	if h.perClient > 0 && h.clients[client] >= h.perClient {
		return nil, nil, false
	}
	ch := make(chan []byte, 4)
	h.subs[ch] = struct{}{}
	h.clients[client]++
	return ch, h.last, true
}

func (h *Hub) unsubscribe(ch chan []byte, client string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.subs, ch)
	if h.clients[client]--; h.clients[client] <= 0 {
		delete(h.clients, client)
	}
}

// viewers is how many streams are open.
func (h *Hub) viewers() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs)
}

// clientAddr is who a request comes from. Behind a reverse proxy on this machine that is the last
// entry of X-Forwarded-For, the one the proxy added itself; the header is ignored from anyone else,
// who could put anything in it. An IPv6 client is its /64, which is what one home or host is given.
func clientAddr(r *http.Request) string {
	ap, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	ip := ap.Addr().Unmap()
	if ip.IsLoopback() {
		xff := r.Header.Values("X-Forwarded-For")
		if len(xff) > 0 {
			last := xff[len(xff)-1]
			last = strings.TrimSpace(last[strings.LastIndexByte(last, ',')+1:])
			if fwd, err := netip.ParseAddr(last); err == nil {
				ip = fwd.Unmap()
			}
		}
	}
	if ip.Is6() {
		if p, err := ip.Prefix(64); err == nil {
			return p.String()
		}
	}
	return ip.String()
}

// Events is the SSE endpoint. The stream is gzipped when the browser accepts it: consecutive
// snapshots are nearly identical, so one compressor kept across the whole stream shrinks it many
// times over.
func (h *Hub) Events(w http.ResponseWriter, r *http.Request) {
	client := clientAddr(r)
	ch, last, ok := h.subscribe(client)
	if !ok {
		w.Header().Set("Retry-After", "10")
		http.Error(w, "too many viewers, try again later", http.StatusServiceUnavailable)
		return
	}
	defer h.unsubscribe(ch, client)

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	// Otherwise a reverse proxy such as nginx holds the stream back in its buffers.
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)

	var out io.Writer = w
	flush := rc.Flush
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("Vary", "Accept-Encoding")
		gz, _ := gzip.NewWriterLevel(w, gzip.BestSpeed) // the fastest level is also the smallest in memory, per viewer
		defer gz.Close()
		out = gz
		flush = func() error {
			if err := gz.Flush(); err != nil {
				return err
			}
			return rc.Flush()
		}
	}

	// Every write gets its own deadline, so a stalled viewer is dropped while a slow one stays.
	deadline := func() { rc.SetWriteDeadline(time.Now().Add(h.writeTimeout)) }

	send := func(msg []byte) bool {
		deadline()
		if _, err := out.Write([]byte("data: ")); err != nil {
			return false
		}
		if _, err := out.Write(msg); err != nil {
			return false
		}
		if _, err := out.Write([]byte("\n\n")); err != nil {
			return false
		}
		return flush() == nil
	}
	if last != nil && !send(last) {
		return
	}
	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case msg := <-ch:
			if !send(msg) {
				return
			}
		case <-keepalive.C:
			deadline()
			if _, err := out.Write([]byte(": keepalive\n\n")); err != nil || flush() != nil {
				return
			}
		}
	}
}

// Handler routes /events to the hub and everything else to the static frontend.
func Handler(h *Hub, static fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events", h.Events)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		if reason := h.captureDown(); reason != "" {
			if h.private {
				reason = "see the server log"
			}
			http.Error(w, "capture down: "+reason, http.StatusServiceUnavailable)
			return
		}
		w.Write([]byte("ok\n"))
	})
	files := http.FileServerFS(static)
	mux.Handle("GET /", files)
	// Vite names everything under assets/ after its content, so a file never changes under its name.
	// Without this, browsers fetch three.js again on every visit: embedded files carry no
	// modification time to revalidate against.
	mux.Handle("GET /assets/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		files.ServeHTTP(w, r)
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		mux.ServeHTTP(w, r)
	})
}

// LocalOnly answers only requests made to this machine by an address or by one of its own names. A
// page served for its owner shows their addresses and processes, and without this a website could
// read it by pointing a domain of its own at 127.0.0.1 (DNS rebinding).
func LocalOnly(next http.Handler, names ...string) http.Handler {
	own := map[string]bool{"localhost": true}
	for _, n := range names {
		if n != "" {
			own[strings.ToLower(n)] = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		host = strings.ToLower(strings.TrimSuffix(strings.Trim(host, "[]"), "."))
		_, err := netip.ParseAddr(host)
		if err != nil && !own[host] && !strings.HasSuffix(host, ".localhost") {
			http.Error(w, "unknown host name; open the page by address or as localhost", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
