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
	first.metadata.Download.Add(150)
	second := newConn("browser.exe")
	second.metadata.Upload.Add(20)
	unknown := newConn("")
	unknown.metadata.OutboundType = C.TypeDNS
	unknown.metadata.Upload.Add(7)
	check := func(active int, down int64) {
		t.Helper()
		apps, count := m.AppTotals()
		if count != active || len(apps) != 2 || apps["browser.exe"] != (AppTraffic{Download: down, Upload: 20}) || apps[""].Upload != 7 {
			t.Fatalf("unexpected app totals %v (%d active)", apps, count)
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
}
