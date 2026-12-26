package atrust

import (
	"context"
	"errors"
	"net"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/mythologyli/zju-connect/internal/bluewing"
	"github.com/mythologyli/zju-connect/internal/ping"
)

const pingNum = 3

type NodeGroup struct {
	WAN []string
	LAN []string
}

// Addresses are scoped to one authenticated resource group. A backup is
// selected only from peers that answered the same round of probes.
type nodePair struct {
	primary, backup string
}

func (g NodeGroup) contains(address string) bool {
	return address != "" && (slices.Contains(g.WAN, address) || slices.Contains(g.LAN, address))
}

func (c *Client) probeNodes(ctx context.Context) (map[string]nodePair, error) {
	var handshakeErr error
	var first sync.Once
	probe := func(ctx context.Context, address string) (net.Conn, error) {
		conn, err := openTLS(ctx, c.underlayDialer, "tcp", address, tunnelTLSConfig(c.tlsKeyLogWriter), bluewing.ATrustProbeTLS)
		if err != nil {
			var transport *transportError
			if !errors.As(err, &transport) {
				first.Do(func() { handshakeErr = err })
			}
			return nil, err
		}
		// This is only a handshake. Close the raw socket without letting
		// close_notify block a cancelled probe on a broken connection.
		return conn.NetConn(), nil
	}
	nodes := selectBestNodes(c.NodeGroups, func(groups map[string][]string) map[string]nodePair {
		return getBestReachableNodes(ctx, groups, probe)
	})
	if len(nodes) == 0 && handshakeErr != nil {
		return nodes, handshakeErr
	}
	return nodes, ctx.Err()
}

func selectBestNodes[T comparable](nodeGroups map[string]NodeGroup, probe func(map[string][]string) map[string]T) map[string]T {
	var empty T
	wanNodeGroups := make(map[string][]string, len(nodeGroups))
	for group, nodes := range nodeGroups {
		wanNodeGroups[group] = nodes.WAN
	}
	bestNodes := probe(wanNodeGroups)

	fallbackNodeGroups := make(map[string][]string)
	for group, nodes := range nodeGroups {
		if bestNodes[group] == empty && len(nodes.LAN) > 0 {
			fallbackNodeGroups[group] = nodes.LAN
		}
	}

	if len(fallbackNodeGroups) == 0 {
		return bestNodes
	}
	for group, node := range probe(fallbackNodeGroups) {
		bestNodes[group] = node
	}
	return bestNodes
}

// A shared endpoint is sampled once per round, even if several groups use it.
// Bound concurrent dials independently of the size of the resource manifest.
func getBestReachableNodes(ctx context.Context, groups map[string][]string, dial func(context.Context, string) (net.Conn, error)) map[string]nodePair {
	const maxConcurrent = 12
	probes := make(map[string]*ping.TCPing)
	slots := make(chan struct{}, maxConcurrent)
	var wg sync.WaitGroup
outer:
	for _, nodes := range groups {
		for _, address := range nodes {
			if probes[address] != nil {
				continue
			}
			host, service, err := net.SplitHostPort(address)
			if err != nil || host == "" {
				continue
			}
			port, err := strconv.ParseUint(service, 10, 16)
			if err != nil || port == 0 {
				continue
			}
			select {
			case <-ctx.Done():
				break outer
			case slots <- struct{}{}:
			}
			probe := ping.NewTCPing()
			probe.SetTLSProbe(func(ctx context.Context) (net.Conn, error) { return dial(ctx, address) })
			probe.SetTarget(&ping.Target{Protocol: ping.TCP, Host: host, Port: int(port),
				Counter: pingNum, Interval: 500 * time.Millisecond, Timeout: time.Second})
			probes[address] = probe
			wg.Go(func() {
				defer func() { <-slots }()
				<-probe.StartWithContext(ctx)
			})
		}
	}
	wg.Wait()
	selected := make(map[string]nodePair)
	for group, nodes := range groups {
		var pair nodePair
		var first, second time.Duration
		for _, address := range nodes {
			p := probes[address]
			if p == nil || address == pair.primary || address == pair.backup {
				continue
			}
			score, ok := nodeProbeScore(p.Result())
			if !ok {
				continue
			}
			if pair.primary == "" || score < first {
				pair.backup, second = pair.primary, first
				pair.primary, first = address, score
			} else if pair.backup == "" || score < second {
				pair.backup, second = address, score
			}
		}
		if pair.primary != "" {
			selected[group] = pair
		}
	}
	return selected
}

func nodeProbeScore(result *ping.Result) (time.Duration, bool) {
	if result == nil || result.SuccessCounter == 0 {
		return 0, false
	}
	penalty := time.Second
	if result.Target != nil && result.Target.Timeout > 0 {
		penalty = result.Target.Timeout
	}
	return result.Avg() + time.Duration(result.Failed())*penalty, true
}
