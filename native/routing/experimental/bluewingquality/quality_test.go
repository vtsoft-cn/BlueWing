package bluewingquality

import (
	"bufio"
	"context"
	"fmt"
	"github.com/sagernet/sing-box/option"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

func fake(t *testing.T, kind string, reply func(net.Conn, *http.Request), duration time.Duration) Sample {
	t.Helper()
	client, server := net.Pipe()
	defer client.Close()
	go func() {
		defer server.Close()
		reader := bufio.NewReader(server)
		for {
			req, err := http.ReadRequest(reader)
			if err != nil {
				return
			}
			if req.Host != host || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" {
				return
			}
			reply(server, req)
		}
	}()
	return measureStream(context.Background(), client, kind, duration, time.Now())
}
func canned(c net.Conn, n int) {
	fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", n, strings.Repeat("x", n))
}
func TestMeasuredBodies(t *testing.T) {
	for _, kind := range []string{"long", "download", "upload", "check"} {
		got := fake(t, kind, func(c net.Conn, r *http.Request) {
			switch r.URL.RequestURI() {
			case "/__down?bytes=1":
				canned(c, 1)
			case "/__down?bytes=1048576":
				canned(c, download)
			case "/__up":
				if r.Method != "POST" {
					return
				}
				n, e := io.Copy(io.Discard, r.Body)
				if e != nil || n != upload {
					return
				}
				canned(c, 2)
			}
		}, time.Millisecond)
		if got.Failure != "" || got.Bytes != map[string]int64{"long": 1, "download": download, "upload": upload, "check": 1}[kind] || got.Millis < 1 {
			t.Fatalf("%s: %+v", kind, got)
		}
	}
}
func TestNoRedialOrRedirect(t *testing.T) {
	for _, test := range []struct{ kind, reply, reason string }{
		{"long", "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 1\r\n\r\nx", "closed"},
		{"check", "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/\r\nContent-Length: 0\r\n\r\n", "http"},
		{"download", "HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\nx", "incomplete"},
	} {
		sample := fake(t, test.kind, func(c net.Conn, r *http.Request) { io.WriteString(c, test.reply) }, time.Millisecond)
		if sample.Failure != test.reason || sample.Millis != 0 {
			t.Fatalf("%s: %+v", test.kind, sample)
		}
	}
}
func TestQualityRejectsInvalidAndCancels(t *testing.T) {
	if Measure(context.Background(), option.Options{}, "invalid", nil).Failure != "config" {
		t.Fatal("invalid measurement accepted")
	}
	c, s := net.Pipe()
	defer c.Close()
	defer s.Close()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if got := measureStream(ctx, c, "long", time.Minute, time.Now()); got.Failure != "cancelled" {
		t.Fatal(got)
	}
}
