package libbox

import (
	"context"
	"net"
	"net/netip"
	"strings"
	"sync/atomic"

	"github.com/sagernet/sing-box/adapter"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/dns"
	"github.com/sagernet/sing-box/dns/transport"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"github.com/sagernet/sing/service"
)

// Only the public box owns this resolver. A handover can replace the
// physical DNS server without rebuilding its TUN or closing application flows.
type blueWingResolver struct {
	address   atomic.Pointer[netip.Addr]
	transport adapter.DNSTransport
}
type changingDialer struct {
	N.Dialer
	resolver *blueWingResolver
}

func (d changingDialer) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if ip := d.resolver.address.Load(); ip != nil {
		dest.Addr = *ip
		dest.Fqdn = ""
	}
	return d.Dialer.DialContext(ctx, network, dest)
}
func (r *blueWingResolver) register(ctx context.Context) {
	registry := service.FromContext[adapter.DNSTransportRegistry](ctx).(*dns.TransportRegistry)
	dns.RegisterTransport[option.RemoteDNSServerOptions](registry, C.DNSTypeUDP, func(ctx context.Context, logger log.ContextLogger, tag string, options option.RemoteDNSServerOptions) (adapter.DNSTransport, error) {
		if tag != "bootstrap" {
			return transport.NewUDP(ctx, logger, tag, options)
		}
		dial, err := dns.NewRemoteDialer(ctx, options)
		if err != nil {
			return nil, err
		}
		dest := options.DNSServerAddressOptions.Build()
		if dest.Port == 0 {
			dest.Port = 53
		}
		r.transport = transport.NewUDPRaw(logger, dns.NewTransportAdapterWithRemoteOptions(C.DNSTypeUDP, tag, options), changingDialer{dial, r}, dest)
		return r.transport, nil
	})
}
func blueWingServer(resolvers string) (netip.Addr, bool) {
	for _, candidate := range strings.Fields(resolvers) {
		ip, err := netip.ParseAddr(candidate)
		if err == nil && !ip.IsUnspecified() && !ip.IsLoopback() && ip.Unmap().String() != "172.19.0.2" {
			return ip, true
		}
	}
	return netip.MustParseAddr("1.1.1.1"), false
}
func (r *blueWingResolver) update(resolvers string) {
	next, _ := blueWingServer(resolvers)
	r.address.Store(&next)
	if r.transport != nil {
		r.transport.Reset()
	}
}
