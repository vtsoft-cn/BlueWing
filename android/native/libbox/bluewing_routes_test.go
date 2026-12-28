//go:build with_gvisor && with_utls

package libbox

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/miekg/dns"
	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"github.com/sagernet/sing/service"
)

// Keep both DNS transports local while exercising the actual DNS rules,
// reverse mapping, TCP router and TLS/VLESS outbound used by Android.
func fixtureDNS(t *testing.T, tag string, queries chan<- string) option.DNSServerOptions {
	t.Helper()
	conn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &dns.Server{PacketConn: conn, Handler: dns.HandlerFunc(func(w dns.ResponseWriter, q *dns.Msg) {
		queries <- tag
		reply := new(dns.Msg).SetReply(q)
		reply.Answer = []dns.RR{&dns.A{
			Hdr: dns.RR_Header{Name: q.Question[0].Name, Rrtype: dns.TypeA, Class: dns.ClassINET, Ttl: 60},
			A:   net.IPv4(127, 0, 0, 1),
		}}
		_ = w.WriteMsg(reply)
	})}
	go server.ActivateAndServe()
	t.Cleanup(func() { _ = server.Shutdown() })
	return option.DNSServerOptions{Type: C.DNSTypeUDP, Tag: tag, Options: &option.RemoteDNSServerOptions{
		DNSServerAddressOptions: option.DNSServerAddressOptions{Server: "127.0.0.1", ServerPort: uint16(conn.LocalAddr().(*net.UDPAddr).Port)},
	}}
}

type routeCapture struct {
	adapter.ConnectionTracker
	routed chan string
}

// DNS handlers and connection trackers record their tags before the client
// receives a response. Fail immediately if a request skipped either path.
func observedRoute(t *testing.T, tags <-chan string) string {
	t.Helper()
	select {
	case tag := <-tags:
		return tag
	default:
		t.Fatal("no route recorded")
		return ""
	}
}

func (c routeCapture) RoutedConnection(_ context.Context, conn net.Conn, _ adapter.InboundContext, _ adapter.Rule, out adapter.Outbound) net.Conn {
	c.routed <- out.Tag()
	return conn
}

func TestBlueWingLookup(t *testing.T) {
	for target, want := range map[string]string{"223.5.5.5": "geoip-cn", "2400:3200::1": "geoip-cn",
		"192.168.1.1": "lan", "172.31.255.254": "lan", "10.1.2.3": "lan", "169.254.1.2": "lan",
		"fd00::10": "lan", "fe80::1": "lan", "::ffff:192.168.1.1": "lan",
		"WWW.BAIDU.COM.": "geosite-cn", "1.1.1.1": "default", "example.invalid": "default"} {
		if got, err := BlueWingLookup(target); err != nil || got != want {
			t.Errorf("lookup %s=%s (%v), want %s", target, got, err, want)
		}
	}
}

func checkBlueWingRoutes(t *testing.T, profile, cert, target, resolvers string, split bool) {
	t.Helper()
	ctx := service.ContextWithDefaultRegistry(baseContext(nil))
	resolver := new(blueWingResolver)
	resolver.register(ctx)
	options, err := blueWingProxyOptions(ctx, profile, resolvers, split)
	if err != nil {
		t.Fatal(err)
	}
	options.Inbounds = nil
	options.Route.AutoDetectInterface = false
	options.Outbounds[0].Options.(*option.VLESSOutboundOptions).TLS.Certificate = []string{cert}
	local := strings.Contains(resolvers, "192.0.2.53")
	bootstrap := options.DNS.Servers[0].Options.(*option.RemoteDNSServerOptions).Server
	if (local && bootstrap != "192.0.2.53") || (!local && bootstrap != "1.1.1.1") {
		t.Fatalf("unexpected bootstrap resolver %s", bootstrap)
	}
	queries := make(chan string, 8)
	for i, s := range options.DNS.Servers {
		options.DNS.Servers[i] = fixtureDNS(t, s.Tag, queries)
	}
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = instance.Close() })
	if err := instance.Start(); err != nil {
		t.Fatal(err)
	}
	if resolver.transport == nil {
		t.Fatal("public resolver missing")
	}
	resolver.update("172.19.0.2 192.0.2.99")
	if ip := resolver.address.Load(); ip == nil || ip.String() != "192.0.2.99" {
		t.Fatal("handover reused VPN DNS")
	}
	resolver.address.Store(nil) // send all test queries to the original local fixture
	router := instance.Router()
	trace := routeCapture{routed: make(chan string, 8)}
	router.AppendTracker(trace)
	networks, loaded := router.RuleSet("geoip-cn")
	if loaded != split {
		t.Fatalf("geoip-cn loaded %t, want %t", loaded, split)
	}
	if split {
		for addr, want := range map[string]bool{"223.5.5.5:443": true, "[2400:3200::1]:443": true, "1.1.1.1:443": false} {
			if networks.Match(&adapter.InboundContext{Destination: M.ParseSocksaddr(addr)}) != want {
				t.Errorf("wrong IP route for %s", addr)
			}
		}
	}
	// Exercise the actual parsed route order without contacting any LAN hosts.
	for _, address := range []string{"192.168.1.1:443", "10.1.2.3:445", "172.16.0.2:9100", "[fd00::10]:80", "[fe80::1]:80"} {
		lan := &adapter.InboundContext{Inbound: "android", Network: N.NetworkTCP, Destination: M.ParseSocksaddr(address)}
		direct := false
		for _, rule := range router.Rules() {
			if rule.Match(lan) {
				direct = rule.Action().String() == "route(direct)"
				break
			}
		}
		if direct != split {
			t.Errorf("%s direct=%t, split=%t", address, direct, split)
		}
	}
	dnsTarget := &adapter.InboundContext{Inbound: "android", Network: N.NetworkUDP, Destination: M.ParseSocksaddr("172.19.0.2:53")}
	first := router.Rules()[0]
	if !first.Match(dnsTarget) || first.Action().Type() != C.RuleActionTypeHijackDNS {
		t.Fatal("LAN must not override the VPN resolver")
	}

	// Feed only the destination IP to the router, like a TUN client.
	client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(_ context.Context, _, address string) (net.Conn, error) {
			app, inbound := net.Pipe()
			go router.RouteConnectionEx(ctx, inbound, adapter.InboundContext{
				Inbound: "android", Network: N.NetworkTCP, Destination: M.ParseSocksaddr(address),
			}, nil)
			return app, nil
		},
	}}
	for _, site := range []struct {
		host string
		cn   bool
	}{
		{"www.baidu.com", true}, {"github.com", false}, {"www.bilibili.com", true}, {"chatgpt.com", false},
		{"www.taobao.com", true}, {"www.youtube.com", false}, {"www.figma.com", false},
	} {
		wantDNS, wantRoute := "proxy-dns", "proxy"
		if split && site.cn {
			wantRoute = "direct"
			if local {
				wantDNS = "bootstrap"
			}
		}
		q := new(dns.Msg).SetQuestion(dns.Fqdn(site.host), dns.TypeA)
		if _, err := service.FromContext[adapter.DNSRouter](ctx).Exchange(ctx, q, adapter.DNSQueryOptions{}); err != nil {
			t.Fatal(err)
		}
		if got := observedRoute(t, queries); got != wantDNS {
			t.Errorf("%s: DNS=%s, want %s", site.host, got, wantDNS)
		}
		response, err := client.Get(target)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || string(body) != "BlueWing proxy fixture" {
			t.Fatalf("unexpected response %q: %v", body, err)
		}
		if got := observedRoute(t, trace.routed); got != wantRoute {
			t.Errorf("%s: route=%s, want %s", site.host, got, wantRoute)
		}
	}
}
