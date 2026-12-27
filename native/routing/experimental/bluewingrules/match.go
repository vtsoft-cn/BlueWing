// Package bluewingrules performs local, DNS-free projections. A missing or
// unreadable rule set is distinct from a successful negative match.
package bluewingrules

import (
	"context"
	"io"
	"net/netip"

	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/common/srs"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/route/rule"
	M "github.com/sagernet/sing/common/metadata"
)

func Inline(tag string, data io.Reader) (option.RuleSet, error) {
	encoded, err := srs.Read(data, false)
	if err != nil {
		return option.RuleSet{}, err
	}
	plain, err := encoded.Upgrade()
	if err != nil {
		return option.RuleSet{}, err
	}
	return option.RuleSet{Type: C.RuleSetTypeInline, Tag: []string{tag}, InlineOptions: plain}, nil
}

func Match(tag string, data io.Reader, target string) (bool, error) {
	options, err := Inline(tag, data)
	if err != nil {
		return false, err
	}
	set, err := rule.NewLocalRuleSet(context.Background(), nil, tag, options)
	if err != nil {
		return false, err
	}
	defer set.Close()
	m := adapter.InboundContext{Domain: target}
	if addr, err := netip.ParseAddr(target); err == nil {
		m = adapter.InboundContext{Destination: M.Socksaddr{Addr: addr.Unmap(), Port: 443}}
	}
	return set.Match(&m), nil
}
