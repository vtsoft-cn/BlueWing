//go:build linux && !android

package main

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"sync/atomic"
	"time"

	"github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-tun"
	"github.com/sagernet/sing/common/bufio"
	N "github.com/sagernet/sing/common/network"
)

// Only the headless launcher passes this private pipe. No control socket,
// destination metadata or per-application records are needed for the chart.
func init() {
	if os.Getenv("BLUEWING_TRAFFIC_FD") != "3" {
		return
	}
	output := os.NewFile(3, "traffic")
	info, err := output.Stat()
	if err != nil || info.Mode()&(os.ModeSocket|os.ModeNamedPipe) == 0 {
		return
	}
	observeRun = func(ctx context.Context, instance *box.Box) {
		meter := new(trafficMeter)
		instance.Router().AppendTracker(meter)
		go meter.report(ctx, output)
	}
}

type trafficMeter struct {
	up   atomic.Int64
	down atomic.Int64
}

func (m *trafficMeter) RoutedConnection(_ context.Context, conn net.Conn, _ adapter.InboundContext, _ adapter.Rule, _ adapter.Outbound) net.Conn {
	return bufio.NewInt64CounterConn(conn, []*atomic.Int64{&m.up}, []*atomic.Int64{&m.down})
}

func (m *trafficMeter) RoutedPacketConnection(_ context.Context, conn N.PacketConn, _ adapter.InboundContext, _ adapter.Rule, _ adapter.Outbound) N.PacketConn {
	return bufio.NewInt64CounterPacketConn(conn, []*atomic.Int64{&m.up}, nil, []*atomic.Int64{&m.down}, nil)
}

// The web service measures the mixed HTTP/SOCKS listener only, never TUN.
func (m *trafficMeter) RoutedFlow(context.Context, adapter.InboundContext, adapter.Rule, adapter.Outbound) tun.FlowTracker {
	return nil
}

func (m *trafficMeter) report(ctx context.Context, output *os.File) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	start := time.Now()
	stream := json.NewEncoder(output)
	for {
		if err := stream.Encode([3]int64{time.Since(start).Milliseconds(), m.up.Load(), m.down.Load()}); err != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
