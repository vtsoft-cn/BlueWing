package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sagernet/sing-box/include"
)

func TestWebsiteValidation(t *testing.T) {
	for _, value := range []string{"http://127.0.0.1/", "https://intranet/", "https://test.local/", "ftp://github.com/",
		"https://user:password@github.com/", "http://github.com:8080/", "https://github.com/?key=ab"} {
		var s websiteSample
		measureWebsite(context.Background(), websiteInput{URL: value}, func(sample websiteSample) { s = sample })
		if s.Failure != "invalid" {
			t.Errorf("accepted %s", value)
		}
	}
	for _, raw := range []string{"127.0.0.1", "::1", "::ffff:10.7.0.5", "192.168.1.10", "100.100.100.200",
		"169.254.169.254", "198.18.20.8", "168.63.129.16", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "fe80::1", "ff00::1", "8.8.8.8"} {
		if publicWebsiteIPs([]netip.Addr{netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr(raw)}, []netip.Prefix{netip.MustParsePrefix("8.8.8.0/24")}) {
			t.Errorf("accepted mixed answer %s", raw)
		}
	}
}

func TestWebsiteProbe(t *testing.T) {
	var calls atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "CONNECT" || r.Host != "1.1.1.1:80" {
			t.Errorf("wrong destination %s", r.Host)
			return
		}
		c, rw, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(3 * time.Second))
		io.WriteString(c, "HTTP/1.1 200 OK\r\n\r\n")
		request, err := http.ReadRequest(rw.Reader)
		if err != nil {
			t.Error(err)
			return
		}
		if request.Host != "probe.bluewing.org" || request.Method != "HEAD" || request.RequestURI != "/api" ||
			request.Header.Get("Cookie") != "" || request.Header.Get("Authorization") != "" {
			t.Errorf("unexpected probe %s %s", request.Method, request.RequestURI)
		}
		io.WriteString(c, "HTTP/1.1 302 Found\r\nLocation: http://localhost/\r\nContent-Length: 123\r\n\r\n")
	}))
	defer proxy.Close()
	port := proxy.Listener.Addr().(*net.TCPAddr).Port
	test := func(ip, rules string) websiteSample {
		config := fmt.Sprintf(`{
			"dns":{"servers":[{"type":"local","tag":"local"}],"rules":[{"domain":["probe.bluewing.org"],"action":"predefined","answer":["probe.bluewing.org. 60 IN A %s"]}]},
			"outbounds":[{"type":"http","tag":"node-test","server":"127.0.0.1","server_port":%d},
				{"type":"selector","tag":"proxy","outbounds":["node-test"]}],
			"route":{"default_domain_resolver":"local","rules":[%s],"final":"proxy"}}`, ip, port, rules)
		var s websiteSample
		measureWebsite(include.Context(context.Background()), websiteInput{URL: "http://probe.bluewing.org/api", Config: json.RawMessage(config)}, func(sample websiteSample) { s = sample })
		return s
	}
	if got := test("1.1.1.1", `{"domain":["probe.bluewing.org"],"action":"reject"}`); got.Failure != "blocked" || got.DNS != nil {
		t.Fatalf("domain should be blocked before lookup: %+v", got)
	}
	if got := test("1.1.1.1", `{"ip_cidr":["1.1.1.0/24"],"action":"reject"}`); got.Failure != "blocked" || got.DNS == nil {
		t.Fatalf("IP should be blocked after lookup: %+v", got)
	}
	if s := test("10.0.0.1", ""); s.Failure != "private" || calls.Load() != 0 {
		t.Fatalf("private IP contacted: %+v", s)
	}
	s := test("1.1.1.1", "")
	if s.Status != 302 || s.Outbound != "node-test" || s.Protocol != "http" || s.DNS == nil || s.Connect == nil || s.Wait == nil || s.TLS != nil || s.Stage != "done" || calls.Load() != 1 {
		t.Fatalf("probe missing or followed redirect: %+v, requests %d", s, calls.Load())
	}
}

func TestWebsiteKeepsTLSConnection(t *testing.T) {
	var count atomic.Int32
	site := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "HEAD" || r.TLS == nil || r.ProtoMajor != 1 || r.URL.String() != "/status" {
			t.Errorf("unexpected request %s %s over %s", r.Method, r.URL, r.Proto)
		}
		count.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer site.Close()
	conf := site.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	conn, err := tls.Dial("tcp", site.Listener.Addr().String(), conf)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	u, _ := url.Parse("https://probe.bluewing.org/status")
	var result websiteSample
	observeWebsite(conn, u, 30*time.Millisecond, websiteSample{}, func(s websiteSample) { result = s })
	if result.Stage != "done" || result.ReuseStatus != 200 || result.IdleMs == nil || *result.IdleMs < 29 || count.Load() != 2 {
		t.Fatalf("TLS connection not reused: %+v", result)
	}
}

func TestWebsiteIdle(t *testing.T) {
	u, _ := url.Parse("http://probe.bluewing.org/")
	for _, tc := range []struct{ behavior, failure string }{{"reuse", ""}, {"explicit", "serverClose"}, {"close", "closed"}} {
		t.Run(tc.behavior, func(t *testing.T) {
			client, server := net.Pipe()
			defer client.Close()
			server.SetDeadline(time.Now().Add(time.Second))
			client.SetDeadline(time.Now().Add(time.Second))
			go func() {
				defer server.Close()
				reader := bufio.NewReader(server)
				if _, err := http.ReadRequest(reader); err != nil {
					return
				}
				reply := "HTTP/1.1 403 Forbidden\r\nContent-Length: 90\r\n"
				if tc.behavior == "explicit" {
					reply += "Connection: close\r\n"
				}
				io.WriteString(server, reply+"\r\n")
				if tc.behavior != "reuse" {
					return
				}
				if req, err := http.ReadRequest(reader); err == nil && strings.EqualFold(req.Method, "HEAD") {
					io.WriteString(server, "HTTP/1.1 204 No Content\r\n\r\n")
				}
			}()
			var result websiteSample
			observeWebsite(client, u, 25*time.Millisecond, websiteSample{}, func(s websiteSample) { result = s })
			if result.Status != 403 || result.Failure != tc.failure || (result.ReuseStatus == 204) != (tc.behavior == "reuse") {
				t.Fatalf("unexpected result %+v", result)
			}
		})
	}
}
