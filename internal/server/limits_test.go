package server

import (
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

var page fs.FS = fstest.MapFS{"index.html": {Data: []byte("hi")}}

func TestOneClientCannotTakeEveryPlace(t *testing.T) {
	h := NewHub(10)
	h.Public(2)
	for i := range 2 {
		if _, _, ok := h.subscribe("192.0.2.1"); !ok {
			t.Fatalf("stream %d refused", i)
		}
	}
	if _, _, ok := h.subscribe("192.0.2.1"); ok {
		t.Fatal("a third stream was allowed")
	}
	ch, _, ok := h.subscribe("192.0.2.2")
	if !ok {
		t.Fatal("another client was refused")
	}
	h.unsubscribe(ch, "192.0.2.2")
	if _, there := h.clients["192.0.2.2"]; there {
		t.Fatal("the count of a client that left is still kept")
	}
}

func TestClientAddr(t *testing.T) {
	for _, c := range []struct{ remote, forwarded, want string }{
		{"127.0.0.1:5000", "203.0.113.7", "203.0.113.7"},
		{"127.0.0.1:5000", "10.0.0.1, 203.0.113.7", "203.0.113.7"},
		{"198.51.100.2:5000", "203.0.113.7", "198.51.100.2"}, // only a local proxy is believed
		{"127.0.0.1:5000", "", "127.0.0.1"},
		{"[2001:db8:1:2:3:4:5:6]:80", "", "2001:db8:1:2::/64"},
	} {
		r := httptest.NewRequest("GET", "/events", nil)
		r.RemoteAddr = c.remote
		if c.forwarded != "" {
			r.Header.Set("X-Forwarded-For", c.forwarded)
		}
		if got := clientAddr(r); got != c.want {
			t.Errorf("clientAddr(%s, %q) = %s, want %s", c.remote, c.forwarded, got, c.want)
		}
	}
}

func TestStalledViewerIsDropped(t *testing.T) {
	h := NewHub(0)
	h.writeTimeout = 200 * time.Millisecond
	srv := httptest.NewServer(Handler(h, page))
	defer srv.Close()

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.(*net.TCPConn).SetReadBuffer(4096)
	fmt.Fprint(conn, "GET /events HTTP/1.1\r\nHost: x\r\n\r\n") // and never read the answer

	msg := []byte(strings.Repeat("x", 1<<20))
	joined := false
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		h.Publish(msg)
		switch {
		case h.viewers() == 1:
			joined = true
		case joined:
			return
		}
	}
	t.Fatalf("viewer still connected (joined: %v)", joined)
}

func TestLocalOnly(t *testing.T) {
	h := LocalOnly(Handler(NewHub(0), page), "127.0.0.1", "box", "box.local")
	for host, want := range map[string]int{
		"127.0.0.1:7777":      http.StatusOK,
		"localhost:5173":      http.StatusOK,
		"[::1]:7777":          http.StatusOK,
		"192.168.1.20:7777":   http.StatusOK,
		"box.local:7777":      http.StatusOK,
		"rebind.example:7777": http.StatusForbidden,
		"localhost.example":   http.StatusForbidden,
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Host = host
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Errorf("Host %s: %d, want %d", host, w.Code, want)
		}
	}
}

func TestPublicHealthHidesTheReason(t *testing.T) {
	h := NewHub(0)
	h.Public(1)
	h.SetCaptureDown("eth9: secret detail")
	w := httptest.NewRecorder()
	Handler(h, page).ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
	if w.Code != http.StatusServiceUnavailable || strings.Contains(w.Body.String(), "secret") {
		t.Fatalf("%d %q", w.Code, w.Body.String())
	}
}
