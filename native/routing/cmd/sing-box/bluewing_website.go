package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"time"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/experimental/bluewingquality"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/group"
	R "github.com/sagernet/sing-box/route/rule"
	SJ "github.com/sagernet/sing/common/json"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"github.com/sagernet/sing/service"

	"github.com/spf13/cobra"
)

// One short-lived process per path. The parent supplies a public-only snapshot
// over stdin. Never attach to the running router, its listeners or its cache.
func init() {
	commandTools.AddCommand(&cobra.Command{
		Use: "website", Short: "Measure one public website path", Args: cobra.NoArgs,
		Run: func(_ *cobra.Command, _ []string) {
			encoder := json.NewEncoder(os.Stdout)
			report := func(s websiteSample) { _ = encoder.Encode(s) }
			var input websiteInput
			if json.NewDecoder(io.LimitReader(os.Stdin, 16<<20)).Decode(&input) != nil {
				report(websiteSample{Stage: "prepare", Failure: "config"})
				return
			}
			measureWebsite(globalCtx, input, report)
		},
	})
}

type websiteInput struct {
	URL      string
	Seconds  int
	Excluded []netip.Prefix
	Config   json.RawMessage
}

// Keep the wire format closed. In particular, dialer errors, credentials,
// headers and response bodies never cross back into a renderer.
type websiteSample struct {
	Stage       string `json:"stage"`
	Failure     string `json:"failure,omitempty"`
	Outbound    string `json:"outbound,omitempty"`
	Protocol    string `json:"protocol,omitempty"`
	DNS         *int64 `json:"dns,omitempty"`
	Connect     *int64 `json:"connect,omitempty"`
	TLS         *int64 `json:"tls,omitempty"`
	Wait        *int64 `json:"wait,omitempty"`
	Status      int    `json:"status,omitempty"`
	IdleMs      *int64 `json:"idleMs,omitempty"`
	ReuseMs     *int64 `json:"reuseMs,omitempty"`
	ReuseStatus int    `json:"reuseStatus,omitempty"`
}

func ms(d time.Duration) *int64 {
	v := d.Round(time.Millisecond).Milliseconds()
	return &v
}

func failureCode(err error) string {
	var n net.Error
	var cert *tls.CertificateVerificationError
	var unknown x509.UnknownAuthorityError
	switch {
	case errors.As(err, &cert), errors.As(err, &unknown):
		return "certificate"
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &n) && n.Timeout():
		return "timeout"
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF), errors.Is(err, net.ErrClosed):
		return "closed"
	case R.IsRejected(err):
		return "blocked"
	default:
		return "network"
	}
}

// Check the whole answer set before handing numeric addresses to the outbound.
// Never send an unchecked hostname to a second resolver at connect time.
var publicWebsiteIPs = bluewingquality.PublicIPs

func measureWebsite(parent context.Context, input websiteInput, report func(websiteSample)) {
	s := websiteSample{Stage: "prepare"}
	fail := func(code string) { s.Failure = code; report(s) }
	u, err := url.Parse(input.URL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Port() != "" ||
		u.User != nil || u.RawQuery != "" || u.Fragment != "" || !group.EligiblePublicHost(u.Hostname()) ||
		(input.Seconds != 0 && input.Seconds != 60 && input.Seconds != 300) {
		fail("invalid")
		return
	}
	ctx, stop := context.WithCancel(service.ExtendContext(parent))
	defer stop()
	options, err := SJ.UnmarshalExtendedContext[option.Options](ctx, input.Config)
	if err != nil || options.Route == nil || options.Route.Final != "proxy" || options.DNS == nil ||
		options.Experimental != nil || len(options.Inbounds)+len(options.Services)+len(options.Endpoints) != 0 {
		fail("config")
		return
	}
	options.Log = &option.LogOptions{Disabled: true}
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		fail("config")
		return
	}
	defer instance.Close()
	if instance.PreStart() != nil {
		fail("config")
		return
	}
	dns := service.FromContext[adapter.DNSRouter](ctx)
	if dns == nil {
		fail("config")
		return
	}
	host := u.Hostname()
	meta := adapter.InboundContext{Inbound: "mixed-in", Network: N.NetworkTCP, Domain: host,
		Source: M.ParseSocksaddr("127.0.0.1:1024"), Destination: M.Socksaddr{Fqdn: host, Port: 443}, Protocol: C.ProtocolTLS}
	if u.Scheme == "http" {
		meta.Destination.Port = 80
		meta.Protocol = C.ProtocolHTTP
	}
	if _, allowed := bluewingquality.Route(instance, meta); !allowed {
		fail("blocked")
		return
	}
	deadline := time.Now().Add(16 * time.Second)
	first, cancel := context.WithDeadline(adapter.WithContext(ctx, &meta), deadline)
	defer cancel()
	s.Stage = "dns"
	report(s)
	started := time.Now()
	answers, err := dns.Lookup(first, host, adapter.DNSQueryOptions{Strategy: C.DomainStrategyPreferIPv4, DisableCache: true})
	s.DNS = ms(time.Since(started))
	if err != nil {
		fail(failureCode(err))
		return
	}
	if len(answers) == 0 {
		fail("network")
		return
	}
	if !publicWebsiteIPs(answers, input.Excluded) {
		fail("private")
		return
	}
	meta.DestinationAddresses = answers
	out, found := bluewingquality.Route(instance, meta)
	if !found || out == nil || out.Type() == "block" {
		fail("blocked")
		return
	}
	s.Outbound = out.Tag()
	leaf := out
	for range 4 {
		sel, ok := leaf.(interface{ Now() string })
		if !ok {
			break
		}
		leaf, found = instance.Outbound().Outbound(sel.Now())
		if !found {
			fail("config")
			return
		}
	}
	if leaf.Type() == "block" {
		fail("blocked")
		return
	}
	s.Protocol = leaf.Type()
	if leaf.Type() != "direct" {
		s.Outbound = leaf.Tag()
	} else if out.Tag() != "direct" && out.Tag() != "site-direct" {
		fail("config")
		return
	}
	s.Stage = "connect"
	report(s)
	started = time.Now()
	conn, err := N.DialParallel(first, out, N.NetworkTCP, M.Socksaddr{Port: meta.Destination.Port}, answers, false, 300*time.Millisecond)
	s.Connect = ms(time.Since(started))
	if err != nil {
		fail(failureCode(err))
		return
	}
	defer conn.Close()
	conn.SetDeadline(deadline)
	if u.Scheme == "https" {
		s.Stage = "tls"
		report(s)
		started = time.Now()
		secure := tls.Client(conn, &tls.Config{ServerName: host, NextProtos: []string{"http/1.1"}})
		err = secure.HandshakeContext(first)
		s.TLS = ms(time.Since(started))
		if err != nil {
			fail(failureCode(err))
			return
		}
		conn = secure
	}
	observeWebsite(conn, u, time.Duration(input.Seconds)*time.Second, s, report)
}

// Send only a HEAD request with a fixed header set. Reading the first byte
// separately keeps header parsing out of TTFB. No redirects, cookies or retries.
func websiteHead(conn net.Conn, reader *bufio.Reader, u *url.URL, closeAfter bool, pending <-chan error) (int, bool, *int64, error) {
	req := &http.Request{Method: http.MethodHead, URL: u, Host: u.Host, Close: closeAfter,
		Header: http.Header{"User-Agent": {"BlueWing/WebsiteTest"}}}
	started := time.Now()
	if err := req.Write(conn); err != nil {
		return 0, false, nil, err
	}
	var err error
	if pending == nil {
		_, err = reader.Peek(1)
	} else {
		err = <-pending
	}
	if err != nil {
		return 0, false, nil, err
	}
	wait := ms(time.Since(started))
	for range 4 {
		res, err := http.ReadResponse(reader, req)
		if err != nil {
			return 0, false, nil, err
		}
		res.Body.Close()
		if res.StatusCode >= 200 && res.StatusCode <= 599 {
			return res.StatusCode, res.Close, wait, nil
		}
	}
	return 0, false, nil, errors.New("unexpected HTTP response")
}

// Observe the very same idle TCP/TLS connection. A new dial or a transparent
// retry here could make a broken connection look healthy.
func observeWebsite(conn net.Conn, u *url.URL, idle time.Duration, s websiteSample, report func(websiteSample)) {
	s.Stage = "response"
	report(s)
	reader := bufio.NewReader(io.LimitReader(conn, 128<<10))
	status, closed, wait, err := websiteHead(conn, reader, u, idle == 0, nil)
	if err != nil {
		s.Failure = failureCode(err)
		report(s)
		return
	}
	s.Status, s.Wait = status, wait
	if idle > 0 {
		s.Stage = "idle"
		if closed {
			s.Failure = "serverClose"
			report(s)
			return
		}
		// Keep a single read pending through the wait and the next write. A
		// forced read timeout can permanently break some multiplexed transports.
		conn.SetDeadline(time.Time{})
		report(s)
		started := time.Now()
		pending := make(chan error, 1)
		go func() {
			_, readErr := reader.Peek(1)
			pending <- readErr
		}()
		select {
		case readErr := <-pending:
			s.IdleMs = ms(time.Since(started))
			if readErr != nil {
				s.Failure = "closed"
			} else {
				// Unsolicited data (e.g. a body after HEAD) is not a new response.
				s.Failure = "network"
			}
			report(s)
			return
		case <-time.After(idle):
			s.IdleMs = ms(time.Since(started))
		}
		s.Stage = "reuse"
		report(s)
		conn.SetDeadline(time.Now().Add(8 * time.Second))
		status, _, wait, err = websiteHead(conn, reader, u, true, pending)
		if err != nil {
			s.Failure = failureCode(err)
			report(s)
			return
		}
		s.ReuseMs, s.ReuseStatus = wait, status
	}
	s.Stage = "done"
	report(s)
}
