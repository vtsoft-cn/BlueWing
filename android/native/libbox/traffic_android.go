package libbox

import (
	"context"
	"github.com/mythologyli/zju-connect/mobile/traffic"
	"github.com/sagernet/sing-box/adapter"
	tun "github.com/sagernet/sing-tun"
	"github.com/sagernet/sing/common/bufio"
	N "github.com/sagernet/sing/common/network"
	"net"
	"net/netip"
	"sync/atomic"
)

type appMeter struct{ *traffic.Meter }

func (m appMeter) get(proto byte, md adapter.InboundContext, out adapter.Outbound) *traffic.Counter {
	dst := md.OriginDestination
	if !dst.Addr.IsValid() {
		dst = md.RouteOriginalDestination
	}
	if !dst.Addr.IsValid() {
		dst = md.Destination
	}
	c := m.Resolve(proto, netip.AddrPortFrom(md.Source.Addr, md.Source.Port), netip.AddrPortFrom(dst.Addr, dst.Port))
	if out != nil {
		c.Routed(out.Tag())
	}
	return c
}
func (m appMeter) RoutedConnection(_ context.Context, conn net.Conn, md adapter.InboundContext, _ adapter.Rule, out adapter.Outbound) net.Conn {
	c := m.get(6, md, out)
	return bufio.NewInt64CounterConn(conn, []*atomic.Int64{&c.Up}, []*atomic.Int64{&c.Down})
}
func (m appMeter) RoutedPacketConnection(_ context.Context, conn N.PacketConn, md adapter.InboundContext, _ adapter.Rule, out adapter.Outbound) N.PacketConn {
	c := m.get(17, md, out)
	return bufio.NewInt64CounterPacketConn(conn, []*atomic.Int64{&c.Up}, nil, []*atomic.Int64{&c.Down}, nil)
}
func (m appMeter) RoutedFlow(_ context.Context, md adapter.InboundContext, _ adapter.Rule, out adapter.Outbound) tun.FlowTracker {
	proto := byte(6)
	if md.Network == "udp" {
		proto = 17
	}
	return appFlow{m.get(proto, md, out)}
}

type appFlow struct{ *traffic.Counter }

func (appFlow) AttachFlow(tun.FlowHandle)     {}
func (f appFlow) CountForward(n int)          { f.Up.Add(int64(n)) }
func (f appFlow) CountReverse(n int)          { f.Down.Add(int64(n)) }
func (appFlow) FlowEstablished()              {}
func (appFlow) CloseFlow(tun.FlowCloseReason) {}
