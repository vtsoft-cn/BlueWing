package easyconnect

import (
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/mythologyli/zju-connect/client"
	"inet.af/netaddr"
)

type resourceRule struct {
	address          netaddr.IPRange
	domain, protocol string
	min, max         int
}

func listSeparator(r rune) bool { return r == ';' || r == ',' || r == '；' || r == '，' }

var normalizeSeparators = strings.NewReplacer(",", ";", "；", ";", "，", ";")

// Preserve empty items in the middle. Removing them can shift ports to the
// wrong hosts. A trailing separator, however, is common in gateway exports.
func resourceList(text string) []string {
	text = strings.TrimRightFunc(strings.TrimSpace(text), listSeparator)
	if text == "" {
		return nil
	}
	return strings.Split(normalizeSeparators.Replace(text), ";")
}

func (s *resourceSet) addRecord(fields map[string]string, includeDomains bool) error {
	invalid := func(reason string) error {
		return resourceFailure("RESOURCE_RULE_INVALID", "resource-rules", fmt.Sprintf("Rc #%d: %s", s.report.Records, reason))
	}
	switch fields["type"] {
	case "1", "2":
	case "":
		return invalid("missing type")
	default:
		// EasyConnect can also advertise non-network applications.
		s.report.SkippedTypes++
		return nil
	}
	var protocol string
	switch strings.ToLower(fields["proto"]) {
	case "-1", "all":
		protocol = "all"
	case "0", "tcp":
		protocol = "tcp"
	case "1", "udp":
		protocol = "udp"
	case "2", "icmp":
		protocol = "icmp"
	default:
		return invalid("missing or unsupported proto")
	}
	hosts, ports := resourceList(fields["host"]), resourceList(fields["port"])
	if len(hosts) == 0 {
		return invalid("missing host")
	}
	if len(ports) > 1 && len(ports) != len(hosts) && len(hosts) != 1 {
		return invalid(fmt.Sprintf("host/port count mismatch (%d/%d)", len(hosts), len(ports)))
	}
	// One shared host or one shared port is unambiguous. Otherwise lists
	// are positional and must never be expanded into a Cartesian product.
	for i := 0; i < max(len(hosts), len(ports)); i++ {
		host := strings.TrimSpace(hosts[i%len(hosts)])
		rule := resourceRule{protocol: protocol}
		if len(ports) > 0 {
			port := strings.TrimSpace(ports[i%len(ports)])
			if protocol != "icmp" || port != "0~0" {
				var ok bool
				rule.min, rule.max, ok = resourcePorts(port)
				if !ok {
					return invalid(fmt.Sprintf("invalid port at position %d", i+1))
				}
			}
		}
		if !rule.parseHost(host) {
			return invalid(fmt.Sprintf("invalid host or conflicting endpoint port at position %d", i+1))
		}
		if rule.min == 0 && protocol != "icmp" {
			return invalid(fmt.Sprintf("missing port at position %d", i+1))
		}
		if rule.domain != "" && !includeDomains {
			continue
		}
		if _, found := s.seen[rule]; found {
			s.report.Duplicates++
			continue
		}
		if len(s.seen) >= client.MaxResourceTargets {
			return resourceFailure("RESOURCE_LIMIT_EXCEEDED", "resource-rules", "more than 4096 distinct resource rules")
		}
		s.seen[rule] = struct{}{}
		if rule.domain != "" {
			s.domains[rule.domain] = append(s.domains[rule.domain], client.DomainResource{
				PortMin: rule.min, PortMax: rule.max, Protocol: rule.protocol,
			})
			s.report.DomainRules++
		} else {
			s.ipSet.AddRange(rule.address)
			s.ips = append(s.ips, client.IPResource{
				IPMin: rule.address.From().IPAddr().IP, IPMax: rule.address.To().IPAddr().IP,
				PortMin: rule.min, PortMax: rule.max, Protocol: rule.protocol,
			})
			s.report.IPRules++
		}
	}
	return nil
}

func resourcePorts(value string) (int, int, bool) {
	if value == "*" || strings.EqualFold(value, "all") {
		return 1, 65535, true
	}
	lo, hi := value, value
	if index := strings.IndexAny(value, "~-:"); index >= 0 {
		lo, hi = value[:index], value[index+1:]
	}
	a, errA := strconv.ParseUint(strings.TrimSpace(lo), 10, 16)
	b, errB := strconv.ParseUint(strings.TrimSpace(hi), 10, 16)
	if errA != nil || errB != nil || a > b || b == 0 {
		return 0, 0, false
	}
	return max(1, int(a)), int(b), true
}

var domainLabel = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

func resourceDomain(value string) string {
	name := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(value)), ".")
	if len(name) > 253 || strings.Trim(name, "0123456789.") == "" || net.ParseIP(name) != nil {
		return ""
	}
	for _, label := range strings.Split(name, ".") {
		if !domainLabel.MatchString(label) {
			return ""
		}
	}
	return name
}

func (r *resourceRule) parseHost(host string) bool {
	if host == "" {
		return false
	}
	if prefix, err := netaddr.ParseIPPrefix(host); err == nil {
		r.address = prefix.Range()
		return prefix.Bits() != 0 && !prefix.IP().Is4in6()
	}
	if sep := strings.IndexAny(host, "~-"); sep >= 0 && !strings.Contains(host, "://") {
		lo, errLo := netaddr.ParseIP(strings.TrimSpace(host[:sep]))
		hi, errHi := netaddr.ParseIP(strings.TrimSpace(host[sep+1:]))
		if errLo == nil && errHi == nil {
			r.address = netaddr.IPRangeFrom(lo.Unmap(), hi.Unmap())
			return r.address.IsValid()
		}
		if host[sep] == '~' || (errLo == nil && strings.Contains(host[sep+1:], ".")) {
			return false
		}
	}
	if ip, err := netaddr.ParseIP(host); err == nil && ip.Zone() == "" {
		r.address = netaddr.IPRangeFrom(ip.Unmap(), ip.Unmap())
		return true
	}
	if !strings.Contains(host, "://") {
		if strings.Contains(host, "/") {
			return false
		}
		host = "//" + host
	}
	u, err := url.Parse(host)
	if err != nil || u.User != nil || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") {
		return false
	}
	if u.Scheme != "" && u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	if port := u.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 || (r.min != 0 && (n < r.min || n > r.max)) {
			return false
		}
		r.min, r.max = n, n
	} else if r.min == 0 && r.protocol == "tcp" {
		switch u.Scheme {
		case "https":
			r.min, r.max = 443, 443
		case "http":
			r.min, r.max = 80, 80
		}
	}
	if ip, err := netaddr.ParseIP(u.Hostname()); err == nil && ip.Zone() == "" {
		r.address = netaddr.IPRangeFrom(ip.Unmap(), ip.Unmap())
		return true
	}
	r.domain = resourceDomain(strings.TrimPrefix(u.Hostname(), "*."))
	return r.domain != ""
}
