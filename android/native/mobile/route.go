// Package mobile provides the Android bridge to the BlueWing VPN core.
package mobile

import (
	"fmt"
	"net/netip"
	"sort"
	"strings"
)

// NormalizeRoutes validates user-selected company routes and returns canonical
// IPv4 CIDRs, one per line, for Android's VpnService.Builder. A single
// address and a terminal wildcard use the same notation as the desktop UI.
func NormalizeRoutes(input string) (string, error) {
	routes := strings.FieldsFunc(input, func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r'
	})
	if len(routes) == 0 || len(routes) > 1024 {
		return "", fmt.Errorf("enter between 1 and 1024 company routes")
	}
	privateNetworks := [...]netip.Prefix{
		netip.MustParsePrefix("10.0.0.0/8"),
		netip.MustParsePrefix("172.16.0.0/12"),
		netip.MustParsePrefix("192.168.0.0/16"),
	}
	seen := make(map[netip.Prefix]bool)
	var result []string
	for index, route := range routes {
		field := strings.TrimSpace(route)
		if base, ok := strings.CutSuffix(field, ".*"); ok {
			parts := strings.Split(base, ".")
			switch len(parts) {
			case 1, 2, 3:
				field = fmt.Sprintf("%s%s/%d", base, strings.Repeat(".0", 4-len(parts)), 8*len(parts))
			}
		} else if !strings.Contains(field, "/") {
			field += "/32"
		}
		prefix, err := netip.ParsePrefix(field)
		if err != nil || !prefix.Addr().Is4() {
			return "", fmt.Errorf("route %d must be an IPv4 CIDR", index+1)
		}
		prefix = prefix.Masked()
		allowed := false
		for _, network := range privateNetworks {
			if prefix.Bits() >= network.Bits() && network.Contains(prefix.Addr()) {
				allowed = true
				break
			}
		}
		if !allowed {
			return "", fmt.Errorf("route %d must be inside an RFC 1918 private network", index+1)
		}
		if !seen[prefix] {
			seen[prefix] = true
			result = append(result, prefix.String())
		}
	}
	return strings.Join(result, "\n"), nil
}

// Only advertised private IPv4 prefixes become Android enterprise routes.
// Never let a default, public, or malformed entry broaden a split tunnel.
func gatewayRoutes(prefixes []string) string {
	var out []string
	for _, prefix := range prefixes {
		if strings.ContainsAny(prefix, ",*\r\n") || !strings.Contains(prefix, "/") {
			continue
		}
		if p, err := NormalizeRoutes(prefix); err == nil {
			out = append(out, p)
		}
	}
	sort.Strings(out)
	return strings.Join(out, "\n")
}
func NormalizeSuffixes(input string) (string, error) {
	suffixes, err := parseDNSSuffixes(input)
	if err != nil {
		return "", err
	}
	for i, s := range suffixes {
		suffixes[i] = strings.TrimSuffix(s, ".")
	}
	sort.Strings(suffixes)
	return strings.Join(suffixes, "\n"), nil
}
