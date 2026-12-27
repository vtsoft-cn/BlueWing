// Package traffic accounts only for bytes passing through this VPN. It never
// reads the payload, lists running processes or stores visited destinations.
package traffic

import (
	"encoding/binary"
	"encoding/json"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"
)

type Lookup func(protocol int32, local string, lport int32, remote string, rport int32) int32
type Counter struct{ Up, Down, directAt, proxyAt atomic.Int64 }

// Store only the last selection of each public path per UID. An assigned
// route is evidence of a routing decision, not proof a web request succeeded.
func (c *Counter) Routed(tag string) {
	switch tag {
	case "direct":
		c.directAt.Store(time.Now().UnixMilli())
	case "proxy":
		c.proxyAt.Store(time.Now().UnixMilli())
	}
}

func (m *Meter) PublicSnapshot() string {
	m.mu.Lock()
	data := make(map[int32][4]int64, len(m.counters))
	for k, v := range m.counters {
		row := [4]int64{v.Up.Load(), v.Down.Load(), v.directAt.Load(), v.proxyAt.Load()}
		if row != [4]int64{} {
			data[k] = row
		}
	}
	m.mu.Unlock()
	out, _ := json.Marshal(data)
	return string(out)
}

type tuple struct {
	proto         byte
	local, remote netip.AddrPort
}
type owner struct {
	c       *Counter
	expires time.Time
}

type Meter struct {
	lookup   Lookup
	mu       sync.Mutex
	counters map[int32]*Counter
	cache    map[tuple]owner
}

func New(lookup Lookup) *Meter {
	return &Meter{lookup: lookup, counters: map[int32]*Counter{-1: {}}, cache: make(map[tuple]owner)}
}
func (m *Meter) counter(uid int32) *Counter {
	if uid < 0 {
		uid = -1
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if c := m.counters[uid]; c != nil {
		return c
	}
	if len(m.counters) >= 1024 {
		return m.counters[-1]
	}
	c := new(Counter)
	m.counters[uid] = c
	return c
}

// Lookup is a single platform call per new TCP/UDP session. Request and
// reply share a key. A reused port cannot retain an attribution indefinitely.
func (m *Meter) Resolve(proto byte, local, remote netip.AddrPort) *Counter {
	if (proto != 6 && proto != 17) || !local.IsValid() || !remote.IsValid() || m.lookup == nil {
		return m.counter(-1)
	}
	key := tuple{proto, local, remote}
	now := time.Now()
	m.mu.Lock()
	if v, ok := m.cache[key]; ok && now.Before(v.expires) {
		m.mu.Unlock()
		return v.c
	}
	m.mu.Unlock()
	uid := m.lookup(int32(proto), local.Addr().String(), int32(local.Port()), remote.Addr().String(), int32(remote.Port()))
	c := m.counter(uid)
	lifetime := time.Minute
	if uid < 0 {
		lifetime = 5 * time.Second
	}
	m.mu.Lock()
	if len(m.cache) >= 4096 {
		for k, v := range m.cache {
			if now.After(v.expires) {
				delete(m.cache, k)
			}
		}
		if len(m.cache) >= 4096 {
			for k := range m.cache {
				delete(m.cache, k)
				if len(m.cache) < 3584 {
					break
				}
			}
		}
	}
	m.cache[key] = owner{c, now.Add(lifetime)}
	m.mu.Unlock()
	return c
}

func parsePacket(p []byte, up bool) (byte, netip.AddrPort, netip.AddrPort) {
	var a, b netip.AddrPort
	if len(p) < 24 || p[0]>>4 != 4 || binary.BigEndian.Uint16(p[6:8])&0x1fff != 0 {
		return 0, a, b
	}
	start := int(p[0]&15) * 4
	if start < 20 || start+4 > len(p) {
		return 0, a, b
	}
	proto := p[9]
	a = netip.AddrPortFrom(netip.AddrFrom4([4]byte(p[12:16])), binary.BigEndian.Uint16(p[start:start+2]))
	b = netip.AddrPortFrom(netip.AddrFrom4([4]byte(p[16:20])), binary.BigEndian.Uint16(p[start+2:start+4]))
	if up {
		return proto, a, b
	}
	return proto, b, a
}
func (m *Meter) CountPacket(packet []byte, up bool) {
	c := m.Resolve(parsePacket(packet, up))
	if up {
		c.Up.Add(int64(len(packet)))
	} else {
		c.Down.Add(int64(len(packet)))
	}
}
func (m *Meter) Snapshot() string {
	m.mu.Lock()
	data := make(map[int32][2]int64, len(m.counters))
	for k, v := range m.counters {
		u, d := v.Up.Load(), v.Down.Load()
		if u != 0 || d != 0 {
			data[k] = [2]int64{u, d}
		}
	}
	m.mu.Unlock()
	out, _ := json.Marshal(data)
	return string(out)
}
