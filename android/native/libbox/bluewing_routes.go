package libbox

import (
	"bytes"
	"context"
	_ "embed"
	"net/netip"
	"strings"

	"github.com/sagernet/sing-box/experimental/bluewingrules"
	"github.com/sagernet/sing-box/option"
)

// android/build.ps1 stages the same SRS files used by the desktop app.
//
//go:embed geosite-cn.srs
var blueWingSites []byte

//go:embed geoip-cn.srs
var blueWingNetworks []byte

// Keep LAN routing and the on-device preview in sync. Limit the exception to
// private and link-local unicast networks, not all non-public destinations.
var blueWingLAN = []netip.Prefix{
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("172.16.0.0/12"),
	netip.MustParsePrefix("192.168.0.0/16"),
	netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("fc00::/7"),
	netip.MustParsePrefix("fe80::/10"),
}

// BlueWingLookup projects a host or literal through the embedded matcher.
// No DNS or network request is made, and no browsing history is retained.
func BlueWingLookup(target string) (string, error) {
	target = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(target)), ".")
	tag, data := "geosite-cn", blueWingSites
	if addr, err := netip.ParseAddr(target); err == nil {
		for _, block := range blueWingLAN {
			if block.Contains(addr.Unmap()) {
				return "lan", nil
			}
		}
		tag, data = "geoip-cn", blueWingNetworks
	}
	ok, err := bluewingrules.Match(tag, bytes.NewReader(data), target)
	if err != nil {
		return "", err
	}
	if ok {
		return tag, nil
	}
	return "default", nil
}

func blueWingProxyOptions(ctx context.Context, profile, resolvers string, directCN bool) (option.Options, error) {
	config, err := blueWingProxyConfig(profile, resolvers, directCN)
	if err != nil {
		return option.Options{}, err
	}
	options, err := parseConfig(ctx, config)
	if err != nil || !directCN {
		return options, err
	}
	// Install the binary matchers directly. Re-serializing them as JSON
	// would discard the compressed domain and network matchers.
	for _, data := range []struct {
		tag string
		raw []byte
	}{{"geosite-cn", blueWingSites}, {"geoip-cn", blueWingNetworks}} {
		set, err := bluewingrules.Inline(data.tag, bytes.NewReader(data.raw))
		if err != nil {
			return option.Options{}, err
		}
		options.Route.RuleSet = append(options.Route.RuleSet, set)
	}
	return options, nil
}
