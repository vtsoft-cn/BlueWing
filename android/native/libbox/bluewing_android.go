package libbox

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/mythologyli/zju-connect/mobile/traffic"
	"sync"
	"syscall"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/experimental/bluewingquality"
	"github.com/sagernet/sing-box/option"
	tun "github.com/sagernet/sing-tun"
	"github.com/sagernet/sing/common/logger"
	"github.com/sagernet/sing/service"
)

type BlueWingAndroidPlatform interface {
	OpenProxyTun() (int32, error)
	Owner(protocol int32, local string, localPort int32, remote string, remotePort int32) int32
	ProtectProxySocket(fd int32) bool
}

type blueWingPlatform struct {
	platformInterfaceStub
	android BlueWingAndroidPlatform
}

type blueWingMonitor struct{ interfaceMonitorStub }

func (*blueWingMonitor) Start() error { return nil }
func (*blueWingMonitor) Close() error { return nil }

func (*blueWingPlatform) CreateDefaultInterfaceMonitor(logger.Logger) tun.DefaultInterfaceMonitor {
	return &blueWingMonitor{}
}

func (*blueWingPlatform) UsePlatformInterface() bool { return true }

func (p *blueWingPlatform) AutoDetectInterfaceControl(fd int) error {
	if !p.android.ProtectProxySocket(int32(fd)) {
		return errors.New("Android refused to protect the outbound socket")
	}
	return nil
}

func (p *blueWingPlatform) OpenInterface(options *tun.Options, _ option.TunPlatformOptions) (tun.Tun, error) {
	fd, err := p.android.OpenProxyTun()
	if err != nil {
		return nil, err
	}
	if err := syscall.SetNonblock(int(fd), true); err != nil {
		_ = syscall.Close(int(fd))
		return nil, err
	}
	options.Name, err = getTunnelName(fd)
	if err != nil {
		_ = syscall.Close(int(fd))
		return nil, err
	}
	options.FileDescriptor = int(fd)
	// Android's VpnService owns interface addresses, DNS and routes.
	options.EXP_ExternalConfiguration = true
	device, err := tun.New(*options)
	if err != nil {
		_ = syscall.Close(int(fd))
	}
	return device, err
}

type BlueWingProxy struct {
	resolver blueWingResolver
	dns      adapter.DNSRouter
	mu       sync.Mutex
	instance *box.Box
	meter    *traffic.Meter
	cancel   context.CancelFunc
	closed   bool
}

func NewBlueWingProxy() *BlueWingProxy { return &BlueWingProxy{} }

func (p *BlueWingProxy) Start(profile, resolvers string, directCN bool, android BlueWingAndroidPlatform) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed || p.instance != nil || android == nil {
		return errors.New("proxy session unavailable")
	}
	ctx, cancel := context.WithCancel(baseContext(nil))
	p.resolver.register(ctx)
	options, err := blueWingProxyOptions(ctx, profile, resolvers, directCN)
	if err != nil {
		cancel()
		return err
	}
	ctx = service.ContextWith[adapter.PlatformInterface](ctx, &blueWingPlatform{android: android})
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		cancel()
		return err
	}
	p.meter = traffic.New(android.Owner)
	instance.Router().AppendTracker(appMeter{p.meter})
	if err = instance.Start(); err != nil {
		cancel()
		_ = instance.Close()
		return err
	}
	p.instance, p.cancel = instance, cancel
	p.dns = service.FromContext[adapter.DNSRouter](ctx)
	return nil
}

func (p *BlueWingProxy) NetworkChanged(resolvers string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed || p.instance == nil {
		return
	}
	p.resolver.update(resolvers)
	if p.dns != nil {
		p.dns.ClearCache()
	}
	p.instance.CloseIdleConnections()
}

// Each measurement gets a separate registry, without opening a second TUN.
func BlueWingMeasure(parent context.Context, profile, resolvers, kind string, platform BlueWingAndroidPlatform) (string, error) {
	ctx, cancel := context.WithCancel(baseContext(nil))
	defer cancel()
	stop := context.AfterFunc(parent, cancel)
	defer stop()
	if parent.Err() != nil {
		return "", parent.Err()
	}
	options, err := blueWingProxyOptions(ctx, profile, resolvers, false)
	if err != nil {
		return "", err
	}
	options.Inbounds = nil
	ctx = service.ContextWith[adapter.PlatformInterface](ctx, &blueWingPlatform{android: platform})
	result := bluewingquality.Measure(ctx, options, kind, nil)
	data, err := json.Marshal(result)
	return string(data), err
}

func (p *BlueWingProxy) Stats() string {
	p.mu.Lock()
	m := p.meter
	p.mu.Unlock()
	if m == nil {
		return "{}"
	}
	return m.PublicSnapshot()
}
func (p *BlueWingProxy) Close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	if p.instance != nil {
		p.cancel()
		_ = p.instance.Close()
		p.instance = nil
	}
}
