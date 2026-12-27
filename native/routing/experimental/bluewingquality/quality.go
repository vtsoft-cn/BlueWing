// Package bluewingquality measures a single explicit public outbound. There
// are no listeners, cookies, redirects, application requests or user uploads.
package bluewingquality

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"time"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/group"
	R "github.com/sagernet/sing-box/route/rule"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"github.com/sagernet/sing/service"
)

const host = "speed.cloudflare.com"
const download = 1 << 20
const upload = 512 << 10

type Sample struct {
	Stage   string `json:"stage"`
	Failure string `json:"failure,omitempty"`
	Millis  int64  `json:"ms,omitempty"`
	Bytes   int64  `json:"bytes,omitempty"`
	Status  int    `json:"status,omitempty"`
}

func valid(kind string) bool {
	return kind == "long" || kind == "download" || kind == "upload" || kind == "check"
}

func PublicIPs(ips []netip.Addr, excluded []netip.Prefix) bool {
	if !group.PublicAnswers(ips) {
		return false
	}
	for _, raw := range ips {
		ip := raw.Unmap()
		if ip.Is6() && (!netip.MustParsePrefix("2000::/3").Contains(ip) ||
			netip.MustParsePrefix("2001::/23").Contains(ip) ||
			netip.MustParsePrefix("2002::/16").Contains(ip) ||
			netip.MustParsePrefix("3fff::/20").Contains(ip)) {
			return false
		}
		if ip == netip.MustParseAddr("168.63.129.16") || netip.MustParsePrefix("192.88.99.0/24").Contains(ip) {
			return false
		}
		for _, p := range excluded {
			if p.Contains(ip) {
				return false
			}
		}
	}
	return true
}

func Route(instance *box.Box, meta adapter.InboundContext) (adapter.Outbound, bool) {
	for _, rule := range instance.Router().Rules() {
		meta.ResetRuleCache()
		if !rule.Match(&meta) {
			continue
		}
		switch a := rule.Action().(type) {
		case *R.RuleActionRoute:
			return instance.Outbound().Outbound(a.Outbound)
		case *R.RuleActionSniff:
			continue
		default:
			return nil, false
		}
	}
	return instance.Outbound().Default(), true
}

// A controller provides a dedicated instance with one proxy. Never probe
// a local bypass or a rule-selected different outbound under a candidate's name.
func Measure(parent context.Context, options option.Options, kind string, excluded []netip.Prefix) (result Sample) {
	result = Sample{Stage: "prepare", Failure: "config"}
	if !valid(kind) || options.Route == nil || options.Route.Final != "proxy" || options.DNS == nil ||
		options.Experimental != nil || len(options.Inbounds)+len(options.Services)+len(options.Endpoints) != 0 {
		return
	}
	options.Log = &option.LogOptions{Disabled: true}
	ctx, cancel := context.WithTimeout(parent, 92*time.Second)
	defer cancel()
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		return
	}
	defer instance.Close()
	if instance.PreStart() != nil {
		return
	}
	dns := service.FromContext[adapter.DNSRouter](ctx)
	if dns == nil {
		return
	}
	meta := adapter.InboundContext{Inbound: "mixed-in", Network: N.NetworkTCP, Domain: host,
		Source: M.ParseSocksaddr("127.0.0.1:1024"), Destination: M.Socksaddr{Fqdn: host, Port: 443}, Protocol: C.ProtocolTLS}
	allowed := func() bool {
		out, ok := Route(instance, meta)
		return ok && out != nil && out.Tag() == "proxy" && out.Type() != "direct" && out.Type() != "block"
	}
	if !allowed() {
		return Sample{Stage: "route", Failure: "blocked"}
	}
	start := time.Now()
	first, stop := context.WithTimeout(adapter.WithContext(ctx, &meta), 16*time.Second)
	defer stop()
	answers, err := dns.Lookup(first, host, adapter.DNSQueryOptions{Strategy: C.DomainStrategyPreferIPv4, DisableCache: true})
	if err != nil || len(answers) == 0 {
		return failed(first, "dns", err)
	}
	if !PublicIPs(answers, excluded) {
		return Sample{Stage: "dns", Failure: "private"}
	}
	meta.DestinationAddresses = answers
	if !allowed() {
		return Sample{Stage: "route", Failure: "blocked"}
	}
	out, ok := instance.Outbound().Outbound("proxy")
	if !ok {
		return
	}
	if selector, ok := out.(interface{ Now() string }); ok {
		leaf, exists := instance.Outbound().Outbound(selector.Now())
		if !exists || leaf.Type() == "direct" || leaf.Type() == "block" || leaf.Type() == "selector" {
			return
		}
	}
	raw, err := N.DialParallel(first, out, N.NetworkTCP, M.Socksaddr{Port: 443}, answers, false, 300*time.Millisecond)
	if err != nil {
		return failed(first, "connect", err)
	}
	defer raw.Close()
	conn := tls.Client(raw, &tls.Config{ServerName: host, NextProtos: []string{"http/1.1"}})
	if err = conn.HandshakeContext(first); err != nil {
		return failed(first, "tls", err)
	}
	return measureStream(ctx, conn, kind, time.Minute, start)
}

func failed(ctx context.Context, stage string, err error) Sample {
	var n net.Error
	reason := "network"
	if errors.Is(ctx.Err(), context.Canceled) {
		reason = "cancelled"
	} else if ctx.Err() != nil || errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &n) && n.Timeout()) {
		reason = "timeout"
	}
	return Sample{Stage: stage, Failure: reason}
}

// Use the original TLS stream for the second request. A pooled client might
// silently redial a closed connection and incorrectly report success.
func measureStream(ctx context.Context, conn net.Conn, kind string, idle time.Duration, start time.Time) Sample {
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	reader := bufio.NewReaderSize(conn, 16<<10)
	exchange := func(warm bool) Sample {
		path, method := "/__down?bytes=1", "GET"
		var body io.Reader
		expected := int64(1)
		stage := "warm"
		if !warm {
			stage = kind
			switch kind {
			case "download":
				expected = download
				path = "/__down?bytes=" + strconv.Itoa(download)
			case "upload":
				expected = upload
				path = "/__up"
				method = "POST"
				body = bytes.NewReader(make([]byte, upload))
			}
			if kind != "check" {
				start = time.Now()
			}
		}
		req, _ := http.NewRequestWithContext(ctx, method, "https://"+host+path, body)
		req.Header.Set("Accept-Encoding", "identity")
		req.Header.Set("User-Agent", "BlueWing-Quality")
		req.Header.Set("Cache-Control", "no-store")
		if body != nil {
			req.Header.Set("Content-Type", "application/octet-stream")
		}
		_ = conn.SetDeadline(time.Now().Add(12 * time.Second))
		if err := req.Write(conn); err != nil {
			return failed(ctx, stage, err)
		}
		response, err := http.ReadResponse(reader, req)
		if err != nil {
			return failed(ctx, stage, err)
		}
		// Never wait for an unbounded response to drain on a rejected request.
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			_ = conn.Close()
			return Sample{Stage: stage, Failure: "http", Status: response.StatusCode}
		}
		limit := expected + 1
		if method == "POST" {
			limit = 65537
		}
		n, err := io.Copy(io.Discard, io.LimitReader(response.Body, limit))
		if err != nil || n >= limit || (method == "GET" && n != expected) {
			_ = conn.Close()
			return Sample{Stage: stage, Failure: "incomplete", Status: response.StatusCode}
		}
		_ = response.Body.Close()
		if warm && response.Close {
			return Sample{Stage: "warm", Failure: "closed"}
		}
		return Sample{Stage: "done", Millis: max(1, time.Since(start).Milliseconds()), Bytes: expected, Status: response.StatusCode}
	}
	if kind == "check" {
		return exchange(false)
	}
	if warm := exchange(true); warm.Failure != "" {
		return warm
	}
	if kind == "long" {
		_ = conn.SetDeadline(time.Time{})
		timer := time.NewTimer(idle)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return failed(ctx, "idle", ctx.Err())
		case <-timer.C:
		}
	}
	return exchange(false)
}
