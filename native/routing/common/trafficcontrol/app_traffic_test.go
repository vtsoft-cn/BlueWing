package trafficcontrol

import (
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/sagernet/sing-box/adapter"
	C "github.com/sagernet/sing-box/constant"

	"github.com/gofrs/uuid/v5"
)

func TestAppTotals(t *testing.T) {
	m := NewManager(nil)
	newConn := func(name string) *connTracker {
		conn := &connTracker{metadata: TrackerMetadata{
			ID: uuid.Must(uuid.NewV4()), Upload: new(atomic.Int64), Download: new(atomic.Int64),
		}}
		if name != "" {
			conn.metadata.Metadata.ProcessInfo = &adapter.ConnectionOwner{ProcessPath: filepath.Join("private", name)}
		}
		m.connections.Store(conn.metadata.ID, conn)
		return conn
	}
	first := newConn("Browser.EXE")
	first.metadata.Outbound = "node-demo"
	first.metadata.Metadata.Domain = "private.example"
	first.metadata.Download.Add(150)
	second := newConn("browser.exe")
	second.metadata.Outbound = "direct"
	second.metadata.Upload.Add(20)
	unknown := newConn("")
	unknown.metadata.OutboundType = C.TypeDNS
	unknown.metadata.Outbound = "sensitive gateway name"
	unknown.metadata.Upload.Add(7)
	check := func(active int, down int64) {
		t.Helper()
		apps, count := m.AppTotals()
		if count != active || len(apps) != 2 || apps["browser.exe"].Download != down || apps["browser.exe"].Upload != 20 || apps[""].Upload != 7 {
			t.Fatalf("unexpected app totals %v (%d active)", apps, count)
		}
		paths := apps["browser.exe"].Paths
		if paths["node-demo"].Download != 150 || paths["direct"].Upload != 20 || paths["direct"].Active != 1 ||
			paths["node-demo"].Active != active-1 || apps[""].Paths["dns"].Upload != 7 || apps[""].Paths["dns"].Active != 0 {
			t.Fatalf("unexpected path breakdown %v", apps)
		}
		var pathTotal int64
		for _, path := range paths {
			pathTotal += path.Download
		}
		if pathTotal != down {
			t.Fatalf("path totals %d do not match app totals %d", pathTotal, down)
		}
		if up, received := m.Total(); up != 27 || received != down {
			t.Fatalf("total mismatch: up=%d down=%d", up, received)
		}
	}
	check(2, 150)
	m.leave(first)
	m.leave(first)
	check(1, 150)
	for range closedConnectionsLimit + 1 {
		short := newConn("browser.exe")
		short.metadata.Download.Add(1)
		m.leave(short)
	}
	check(1, 151+closedConnectionsLimit)
	m.Clear()
	check(1, 151+closedConnectionsLimit)
	second.metadata.Download.Add(12)
	check(1, 163+closedConnectionsLimit)
	check(1, 163+closedConnectionsLimit)
}

func TestSummaryOutlet(t *testing.T) {
	if got := summaryOutlet(&TrackerMetadata{Outbound: "transport-tcp-pair_19"}); got != "node-pair_19" {
		t.Fatalf("TCP primary reported as %q", got)
	}
	for _, tag := range []string{"corp-out-d90ca", "corp-packet-icmp-123", "rule-pool-1", "node-abc", "direct", "site-direct", "adaptive-public"} {
		if summaryOutlet(&TrackerMetadata{Outbound: tag}) != tag {
			t.Fatalf("lost outlet %q", tag)
		}
	}
	for _, tag := range []string{"transport-tcp-", "transport-tcp-private.example", "node-https://user@private.example", "my gateway", "corp-out-private.example", "C:/Program", ""} {
		if summaryOutlet(&TrackerMetadata{Outbound: tag}) != "other" {
			t.Fatal("unrecognized labels must not be reported")
		}
	}
}
