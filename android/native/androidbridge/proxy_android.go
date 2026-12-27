package proxymobile

import (
	"context"
	"github.com/sagernet/sing-box/experimental/libbox"
)

type Platform interface {
	OpenProxyTun() (int32, error)
	Owner(protocol int32, local string, localPort int32, remote string, remotePort int32) int32
	ProtectProxySocket(fd int32) bool
}

type Proxy struct {
	instance *libbox.BlueWingProxy
}

func NewProxy() *Proxy { return &Proxy{instance: libbox.NewBlueWingProxy()} }

func (p *Proxy) Start(profile, resolvers string, directCN bool, platform Platform) error {
	return p.instance.Start(profile, resolvers, directCN, platform)
}

func (p *Proxy) Stats() string { return p.instance.Stats() }

func ValidateProfile(profile string) error { return libbox.BlueWingValidateProfile(profile) }

func Lookup(target string) (string, error) { return libbox.BlueWingLookup(target) }

func (p *Proxy) Close() { p.instance.Close() }

func (p *Proxy) NetworkChanged(resolvers string) { p.instance.NetworkChanged(resolvers) }

type Measurement struct {
	ctx    context.Context
	cancel context.CancelFunc
}

func NewMeasurement() *Measurement {
	ctx, cancel := context.WithCancel(context.Background())
	return &Measurement{ctx, cancel}
}
func (m *Measurement) Cancel() { m.cancel() }
func (m *Measurement) Run(profile, resolvers, kind string, platform Platform) (string, error) {
	return libbox.BlueWingMeasure(m.ctx, profile, resolvers, kind, platform)
}
