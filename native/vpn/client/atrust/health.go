package atrust

import (
	"context"
	"sync"
	"time"
)

const (
	fallbackLifetime = 90 * time.Second
	probeCooldown    = 10 * time.Second
	firstProbeRetry  = 15 * time.Second
)

// Health contains only counts and timestamps. Reachability of a tunnel
// endpoint does not assert that any particular business application is up.
type Health struct {
	Groups          int   `json:"groups"`
	FailedGroups    int   `json:"failedGroups"`
	Checking        bool  `json:"checking"`
	LastCheckedAt   int64 `json:"lastCheckedAt"`
	LastSuccessAt   int64 `json:"lastSuccessAt"`
	NextProbeAt     int64 `json:"nextProbeAt"`
	SessionRetrying bool  `json:"sessionRetrying"`
}

type route struct {
	nodePair
	verified time.Time
	misses   int
}

type routeMonitor struct {
	mu          sync.RWMutex
	routes      map[string]route
	health      Health
	wake        chan struct{}
	lastRequest time.Time
	failures    int

	notifyMu sync.Mutex
	notify   func(Health)
}

func (c *Client) Health() Health {
	c.monitor.mu.RLock()
	defer c.monitor.mu.RUnlock()
	return c.monitor.health
}

func (c *Client) publishHealth() {
	m := &c.monitor
	if m.notify == nil {
		return
	}
	// Never hold the route lock across IPC. Read the latest state after
	// acquiring the callback lock so overlapping updates stay ordered.
	m.notifyMu.Lock()
	defer m.notifyMu.Unlock()
	if c.lifecycleCtx.Err() == nil {
		m.notify(c.Health())
	}
}

// Only resources without an explicit group may use the default route.
func resolveGroup(groups map[string]NodeGroup, major, group string) string {
	if _, declared := groups[group]; group == "" && !declared {
		return major
	}
	return group
}

func (c *Client) candidates(group string) nodePair {
	m := &c.monitor
	m.mu.RLock()
	defer m.mu.RUnlock()
	if c.lifecycleCtx.Err() != nil {
		return nodePair{}
	}
	group = resolveGroup(c.NodeGroups, c.MajorNodeGroup, group)
	r := m.routes[group]
	if !c.NodeGroups[group].contains(r.primary) {
		return nodePair{}
	}
	if !c.NodeGroups[group].contains(r.backup) {
		r.backup = ""
	}
	if r.misses > 0 && time.Since(r.verified) >= fallbackLifetime {
		return nodePair{}
	}
	return r.nodePair
}

// applyProbe publishes an entire round atomically. Never count a cached
// route as fresh evidence or let repeated misses extend its lifetime.
func (c *Client) applyProbe(fresh map[string]nodePair, interval time.Duration) time.Duration {
	m := &c.monitor
	now := time.Now()
	m.mu.Lock()
	if c.lifecycleCtx.Err() != nil {
		m.mu.Unlock()
		return 0
	}
	next := make(map[string]route, len(c.NodeGroups))
	successful := 0
	for id, group := range c.NodeGroups {
		if pair := fresh[id]; group.contains(pair.primary) {
			if pair.primary == pair.backup || !group.contains(pair.backup) {
				pair.backup = ""
			}
			next[id] = route{nodePair: pair, verified: now}
			successful++
			continue
		}
		old, ok := m.routes[id]
		if !ok || old.misses >= 2 || now.Sub(old.verified) >= fallbackLifetime || !group.contains(old.primary) {
			continue
		}
		if !group.contains(old.backup) {
			old.backup = ""
		}
		old.misses++
		next[id] = old
	}
	m.routes = next
	h := &m.health
	h.Groups = len(c.NodeGroups)
	h.FailedGroups = h.Groups - successful
	h.LastCheckedAt = now.UnixMilli()
	h.Checking = false
	if successful > 0 {
		h.LastSuccessAt = h.LastCheckedAt
	}
	delay := interval
	if h.FailedGroups > 0 {
		delay = min(interval, firstProbeRetry<<min(m.failures, 2))
		m.failures++
	} else {
		m.failures = 0
	}
	h.NextProbeAt = 0
	if delay > 0 {
		h.NextProbeAt = now.Add(delay).UnixMilli()
	}
	m.mu.Unlock()
	c.l3TunnelMu.Lock()
	tunnel := c.l3Tunnel
	c.l3TunnelMu.Unlock()
	if tunnel != nil {
		tunnel.evictWithdrawnConns(c.NodeGroups, c.MajorNodeGroup)
	}
	c.publishHealth()
	return delay
}

// RequestProbe coalesces manual requests and traffic-triggered checks into
// the existing worker. It never dials from a UI or application goroutine.
func (c *Client) RequestProbe() bool { return c.requestProbe(true) }

func (c *Client) requestProbe(manual bool) bool {
	m := &c.monitor
	m.mu.Lock()
	defer m.mu.Unlock()
	if c.lifecycleCtx.Err() != nil || m.health.NextProbeAt == 0 {
		return false
	}
	if m.health.Checking {
		return true
	}
	if (!manual && m.failures > 0) || time.Since(m.lastRequest) < probeCooldown {
		return false
	}
	select {
	case m.wake <- struct{}{}:
		m.lastRequest = time.Now()
		return true
	default:
		return true
	}
}

func (c *Client) updateBestNodes(ctx context.Context, interval time.Duration) {
	m := &c.monitor
	delay := interval
	if next := c.Health().NextProbeAt; next > 0 {
		delay = time.Until(time.UnixMilli(next))
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		case <-m.wake:
		}
		if ctx.Err() != nil {
			return
		}
		m.mu.Lock()
		m.health.Checking = true
		select {
		case <-m.wake:
		default:
		}
		m.mu.Unlock()
		c.publishHealth()
		fresh, _ := c.probeNodes(ctx)
		if ctx.Err() != nil {
			return
		}
		timer.Reset(c.applyProbe(fresh, interval))
	}
}
