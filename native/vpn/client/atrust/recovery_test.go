package atrust

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"math/big"
	"net"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/resolve"
)

const oldEdge = "edge-a.invalid:443"
const otherEdge = "edge-b.invalid:443"

type labDialer struct {
	mu    sync.Mutex
	block bool
	calls []string
}

func (d *labDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	d.mu.Lock()
	d.calls = append(d.calls, address)
	d.mu.Unlock()
	if d.block {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return nil, errors.New("synthetic loss (no network)")
}
func (d *labDialer) ExcludeIP(ip net.IP) {}
func (d *labDialer) count() int          { d.mu.Lock(); defer d.mu.Unlock(); return len(d.calls) }
func labClient(d *labDialer) *Client {
	c := NewClient(ClientOptions{UnderlayDialer: d})
	c.MajorNodeGroup = "demo"
	c.NodeGroups = map[string]NodeGroup{"demo": {WAN: []string{oldEdge, otherEdge}}}
	c.applyProbe(map[string]nodePair{"demo": {primary: oldEdge}}, time.Minute)
	return c
}
func labCurrent(c *Client) string {
	return c.candidates("demo").primary
}
func labTCP(c *Client) error {
	ctx := context.WithValue(context.Background(), resolve.ContextKeyDomainResource, client.DomainResource{AppID: "fake", NodeGroupID: "demo"})
	_, err := c.DialTCP(ctx, &net.TCPAddr{IP: net.IPv4(192, 0, 2, 7), Port: 443})
	return err
}
func TestMissedRefreshKeepsShortLivedFallback(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := &labDialer{}
		c := labClient(d)
		defer c.Close()
		go c.updateBestNodes(c.lifecycleCtx, time.Minute)
		synctest.Wait()
		time.Sleep(62 * time.Second)
		synctest.Wait()
		if d.count() != 6 || labCurrent(c) != oldEdge {
			t.Fatalf("probe attempts=%d selected=%q", d.count(), labCurrent(c))
		}
		if err := labTCP(c); err == nil || d.count() != 7 {
			t.Fatalf("post-refresh err=%v attempts=%d", err, d.count())
		}
		time.Sleep(2 * time.Minute)
		synctest.Wait()
		if labCurrent(c) != "" {
			t.Fatal("repeated failures extended the life of a stale route")
		}
	})
}

func TestGroupIsolationAndBoundedBackoff(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := NewClient(ClientOptions{})
		defer c.Close()
		c.MajorNodeGroup = "main"
		c.NodeGroups = map[string]NodeGroup{"main": {WAN: []string{oldEdge}}, "branch": {WAN: []string{otherEdge}}}
		both := map[string]nodePair{"main": {primary: oldEdge}, "branch": {primary: otherEdge}}
		if c.applyProbe(both, time.Minute) != time.Minute {
			t.Fatal("wrong normal interval")
		}
		if c.candidates("").primary != oldEdge {
			t.Fatal("missing default group")
		}
		first := c.Health().LastSuccessAt
		time.Sleep(time.Second)
		partial := map[string]nodePair{"main": {primary: oldEdge}}
		if c.applyProbe(partial, time.Minute) != 15*time.Second || c.candidates("branch").primary != otherEdge || c.Health().FailedGroups != 1 || c.Health().Groups != 2 {
			t.Fatal("a failed group erased a good peer or masked a failure")
		}
		if c.applyProbe(partial, time.Minute) != 30*time.Second {
			t.Fatal("expected second backoff step")
		}
		if c.applyProbe(nil, time.Minute) != time.Minute || c.candidates("branch").primary != "" || c.Health().FailedGroups != 2 || c.Health().LastSuccessAt != first+1000 {
			t.Fatal("all-down round reused another group or extended last success")
		}
		if c.applyProbe(both, time.Minute) != time.Minute || c.Health().FailedGroups != 0 {
			t.Fatal("did not restore normal cadence")
		}
		c.NodeGroups["branch"] = NodeGroup{WAN: []string{"replaced.invalid:443"}}
		if c.applyProbe(partial, time.Minute) != 15*time.Second || c.candidates("branch").primary != "" {
			t.Fatal("withdrew endpoint still cached")
		}
		time.Sleep(fallbackLifetime)
		c.applyProbe(nil, time.Minute)
		if c.candidates("main").primary != "" {
			t.Fatal("expired route was retained")
		}
	})
}

func TestRemovedGroupNeverUsesDefaultRoute(t *testing.T) {
	d := &labDialer{}
	c := labClient(d)
	defer c.Close()
	c.NodeGroups["branch"] = NodeGroup{WAN: []string{otherEdge}}
	c.applyProbe(map[string]nodePair{
		"demo":   {primary: oldEdge, backup: "unknown.invalid:443"},
		"branch": {primary: oldEdge},
	}, time.Minute)
	if c.Health().FailedGroups != 1 || c.candidates("") != (nodePair{primary: oldEdge}) || c.candidates("branch").primary != "" {
		t.Fatal("out-of-group peers retained from a stale probe round")
	}

	delete(c.NodeGroups, "branch")
	if _, _, err := c.dialNodeTLS(t.Context(), "branch"); err == nil || d.count() != 0 {
		t.Fatal("removed group borrowed the default peer")
	}
	transport := &trackingNetConn{closed: make(chan struct{})}
	conn := &l3TunnelConn{addr: oldEdge, tlsConn: tls.Client(transport, &tls.Config{}), closeCh: make(chan struct{})}
	tunnel := &L3Tunnel{conns: map[string]*l3TunnelConn{"branch": conn}}
	tunnel.evictWithdrawnConns(c.NodeGroups, c.MajorNodeGroup)
	select {
	case <-transport.closed:
	default:
		t.Fatal("stale tunnel stayed open because its peer was authorized in another group")
	}
}

func TestSinglePeerTimeoutTriggersProbeButCancellationDoesNot(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := &labDialer{block: true}
		c := labClient(d)
		defer c.Close()
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if _, _, err := c.dialNodeTLS(ctx, "demo"); !errors.Is(err, context.Canceled) || d.count() != 0 || len(c.monitor.wake) != 0 {
			t.Fatal("cancelled request triggered a dial or probe")
		}
		ctx, cancel = context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if _, _, err := c.dialNodeTLS(ctx, "demo"); !errors.Is(err, context.DeadlineExceeded) || d.count() != 1 || len(c.monitor.wake) != 1 {
			t.Fatal("timed-out single peer did not wake the monitor")
		}
	})
}

func TestNewTCPAttemptsOnlyProbedPeersOnceAndSharesDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := &labDialer{block: true}
		c := labClient(d)
		defer c.Close()
		c.applyProbe(map[string]nodePair{"demo": {primary: oldEdge, backup: otherEdge}}, time.Minute)
		ctx, cancel := context.WithTimeout(context.Background(), 800*time.Millisecond)
		defer cancel()
		start := time.Now()
		ctx = context.WithValue(ctx, resolve.ContextKeyDomainResource, client.DomainResource{AppID: "fake", NodeGroupID: "demo"})
		_, err := c.DialTCP(ctx, &net.TCPAddr{IP: net.IPv4(192, 0, 2, 7), Port: 443})
		if err == nil || time.Since(start) != 800*time.Millisecond || d.count() != 2 || d.calls[0] != oldEdge || d.calls[1] != otherEdge {
			t.Fatalf("unexpected dial budget: %v, calls %v, err %v", time.Since(start), d.calls, err)
		}
		if len(c.monitor.wake) != 1 {
			t.Fatal("failure did not request a fresh probe")
		}
	})
}

func TestTrafficAndManualProbesCoalesceAndStop(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := &labDialer{}
		c := labClient(d)
		defer c.Close()
		go c.updateBestNodes(c.lifecycleCtx, time.Minute)
		synctest.Wait()
		for range 100 {
			c.requestProbe(false)
		}
		synctest.Wait()
		if !c.Health().Checking {
			t.Fatal("no check after transport failure")
		}
		for range 100 {
			c.RequestProbe()
		}
		time.Sleep(3 * time.Second)
		synctest.Wait()
		if d.count() != 6 || c.Health().Checking || c.RequestProbe() {
			t.Fatalf("unexpected retries, %d dials", d.count())
		}
		time.Sleep(8 * time.Second)
		if !c.RequestProbe() {
			t.Fatal("manual check after cooldown was rejected")
		}
		time.Sleep(3 * time.Second)
		synctest.Wait()
		if d.count() != 12 {
			t.Fatalf("unexpected manual probe count: %d", d.count())
		}
		c.Close()
		if c.RequestProbe() || labCurrent(c) != "" {
			t.Fatal("closed client retained its route or accepted a probe")
		}
	})
}
func TestCloseCancelsInFlightProbes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := &labDialer{block: true}
		c := labClient(d)
		done := make(chan struct{})
		go func() { defer close(done); c.updateBestNodes(c.lifecycleCtx, time.Minute) }()
		synctest.Wait()
		time.Sleep(time.Minute + 600*time.Millisecond)
		synctest.Wait()
		c.Close()
		synctest.Wait()
		select {
		case <-done:
		case <-time.After(time.Millisecond):
			t.Error("probe worker survived client.Close")
			<-done
		}
		if d.count() != 2 {
			t.Fatalf("unexpected dials after cancellation: %d", d.count())
		}
	})
}

// A memory-only TLS peer. The uplink interruption is [60,62) seconds;
// afterwards only edge-b is available. No DNS requests or IP sockets.
type simulatedEdge struct {
	start     time.Time
	server    *tls.Config
	lock      sync.Mutex
	successes int
}

func (s *simulatedEdge) ExcludeIP(net.IP) {}
func (s *simulatedEdge) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	since := time.Since(s.start)
	if since >= 60*time.Second && (since < 62*time.Second || addr != otherEdge) {
		return nil, errors.New("simulated transient uplink failure")
	}
	a, b := net.Pipe()
	go func() {
		defer b.Close()
		peer := tls.Server(b, s.server)
		// The simulated server does not share the client-side probe deadline.
		// A completed probe cancels that context before the peer may resume.
		if err := peer.Handshake(); err != nil {
			return
		}
		s.lock.Lock()
		s.successes++
		s.lock.Unlock()
		var buf [1]byte
		peer.Read(buf[:])
	}()
	return a, nil
}
func TestRecoveryTimeline(t *testing.T) {
	public, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(1), DNSNames: []string{"edge-b.invalid"}, NotBefore: time.Date(1999, 1, 1, 0, 0, 0, 0, time.UTC), NotAfter: time.Date(2035, 1, 1, 0, 0, 0, 0, time.UTC)}
	localCert, err := x509.CreateCertificate(rand.Reader, template, template, public, priv)
	if err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		d := &simulatedEdge{start: start, server: &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{localCert}, PrivateKey: priv}}, SessionTicketsDisabled: true}}
		c := NewClient(ClientOptions{UnderlayDialer: d})
		defer c.Close()
		c.MajorNodeGroup = "demo"
		c.NodeGroups = map[string]NodeGroup{"demo": {WAN: []string{oldEdge, otherEdge}}}
		c.applyProbe(map[string]nodePair{"demo": {primary: oldEdge}}, time.Minute)
		go c.updateBestNodes(c.lifecycleCtx, time.Minute)
		synctest.Wait()
		time.Sleep(62 * time.Second)
		synctest.Wait()
		t.Logf("t=62s, edge-b restored. Stored selection %q", labCurrent(c))
		for time.Since(start) < 125*time.Second && labCurrent(c) != otherEdge {
			time.Sleep(100 * time.Millisecond)
			synctest.Wait()
		}
		elapsed := time.Since(start)
		if labCurrent(c) != otherEdge {
			t.Fatalf("no successful selection, got=%q", labCurrent(c))
		}
		d.lock.Lock()
		n := d.successes
		d.lock.Unlock()
		t.Logf("edge-b became primary at %v, %v after link recovery (%d in-memory TLS handshakes)", elapsed, elapsed-62*time.Second, n)
		if elapsed > 78*time.Second {
			t.Fatalf("took %v to restore a 2s interruption", elapsed-62*time.Second)
		}
		if n != 3 {
			t.Fatalf("expected 3 successful synthetic handshakes, got %d", n)
		}
	})
}
