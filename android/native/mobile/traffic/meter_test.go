package traffic

import (
	"net/netip"
	"testing"
)

func TestUploadAndReply(t *testing.T) {
	calls := 0
	m := New(func(p int32, l string, lp int32, r string, rp int32) int32 {
		if p != 6 || l != "10.0.0.2" || lp != 50001 || r != "10.8.1.2" || rp != 443 {
			t.Fatal("wrong tuple")
		}
		calls++
		return 1222
	})
	packet := []byte{0x45, 0, 0, 24, 0, 0, 0, 0, 64, 6, 0, 0, 10, 0, 0, 2, 10, 8, 1, 2, 195, 81, 1, 187}
	reply := []byte{0x45, 0, 0, 24, 0, 0, 0, 0, 64, 6, 0, 0, 10, 8, 1, 2, 10, 0, 0, 2, 1, 187, 195, 81}
	m.CountPacket(packet, true)
	m.CountPacket(reply, false)
	m.CountPacket(reply, false)
	m.CountPacket([]byte{1, 2, 3}, false)
	if m.Snapshot() != `{"-1":[0,3],"1222":[24,48]}` || calls != 1 {
		t.Fatal(m.Snapshot(), calls)
	}
}
func TestPublicPathsRemainSessionLocal(t *testing.T) {
	m := New(nil)
	c := m.counter(42)
	c.Routed("proxy")
	c.Routed("direct")
	c.Up.Add(5)
	if c.directAt.Load() == 0 || c.proxyAt.Load() == 0 || m.Snapshot() != `{"42":[5,0]}` || m.PublicSnapshot() == m.Snapshot() {
		t.Fatal("mixed public and enterprise snapshots")
	}
	if New(nil).PublicSnapshot() != "{}" {
		t.Fatal("old session retained")
	}
}
func TestBounded(t *testing.T) {
	m := New(func(p int32, l string, lp int32, r string, rp int32) int32 { return lp })
	for n := 0; n < 4600; n++ {
		a := netip.AddrPortFrom(netip.MustParseAddr("10.1.0.1"), uint16(n))
		m.Resolve(17, a, a).Up.Add(1)
	}
	if len(m.counters) > 1024 || len(m.cache) > 4096 {
		t.Fatal("unbounded flow metadata")
	}
	if m.counters[-1].Up.Load() == 0 {
		t.Fatal("overflow not counted")
	}
}
