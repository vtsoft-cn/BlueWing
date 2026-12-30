package easyconnect

import (
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"slices"
	"strings"

	"github.com/mythologyli/zju-connect/client"
	"inet.af/netaddr"
)

type resourceSet struct {
	report  *ResourceReport
	ips     []client.IPResource
	domains client.DomainResources
	ipSet   netaddr.IPSetBuilder
	hosts   map[string][]net.IP
	servers []string
	seen    map[resourceRule]struct{}
}

func (c *Client) parseResources(data string) error {
	return c.decodeResources(data, &ResourceReport{})
}

// Build a complete snapshot first. Failed refreshes must not publish partial
// routes or mix an old DNS server with a new policy.
func (c *Client) decodeResources(data string, report *ResourceReport) error {
	set := resourceSet{
		report: report, ips: []client.IPResource{}, domains: make(client.DomainResources),
		hosts: make(map[string][]net.IP), servers: []string{}, seen: make(map[resourceRule]struct{}),
	}
	if err := set.readXML(data, c.useDomainResource); err != nil {
		return err
	}
	ipSet, err := set.ipSet.IPSet()
	if err != nil {
		return resourceFailure("RESOURCE_RULE_INVALID", "resource-rules", "could not build resource IP set")
	}
	c.ipResources, c.domainResources, c.ipSet = set.ips, set.domains, ipSet
	c.dnsResource, c.dnsServers, c.dnsServer = set.hosts, set.servers, ""
	if len(set.servers) != 0 {
		c.dnsServer = set.servers[0]
	}
	return nil
}

func invalidXML(dec *xml.Decoder) error {
	line, column := dec.InputPos()
	return resourceFailure("RESOURCE_RESPONSE_INVALID", "resource-xml", fmt.Sprintf("invalid resource XML at line %d, column %d", line, column))
}

func (s *resourceSet) readXML(data string, includeDomains bool) error {
	data = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(data), "\uFEFF"))
	if data == "" {
		return resourceFailure("RESOURCE_RESPONSE_INVALID", "resource-xml", "empty resource response")
	}
	if data[0] != '<' {
		return resourceFailure("RESOURCE_RESPONSE_INVALID", "resource-xml", "expected resource XML, received non-XML data")
	}
	dec := xml.NewDecoder(strings.NewReader(data))
	var parents []string
	var rootSeen, listSeen bool
	for {
		token, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return invalidXML(dec)
		}
		switch t := token.(type) {
		case xml.CharData:
			if len(parents) == 0 && strings.TrimSpace(string(t)) != "" {
				return invalidXML(dec)
			}
		case xml.EndElement:
			parents = parents[:len(parents)-1]
		case xml.StartElement:
			name := strings.ToLower(t.Name.Local)
			parent := ""
			if len(parents) == 0 {
				if rootSeen {
					return invalidXML(dec)
				}
				rootSeen = true
				switch name {
				case "resource", "resources", "rcs", "response":
					s.report.Format = name
				case "html", "auth":
					s.report.Format = name
					rejection := &client.ResourceError{
						Code: "RESOURCE_RESPONSE_INVALID", Stage: "resource-xml",
						Reason: "gateway returned " + name + " instead of a resource list",
					}
					if name == "auth" {
						code, message := gatewayFailure([]byte(data))
						rejection.ServerCode = code
						if message != "" {
							rejection.Reason = message
						}
					}
					return rejection
				default:
					return resourceFailure("RESOURCE_SCHEMA_UNSUPPORTED", "resource-xml", "expected Resource or Rcs root")
				}
			} else {
				parent = parents[len(parents)-1]
			}

			// Accept only known containers. Never interpret arbitrary nested
			// XML (e.g. examples on an error page) as access rules.
			container := parent == "resource" || parent == "resources" || parent == "rcs"
			switch {
			case parent == "",
				parent == "response" && (name == "resource" || name == "resources" || name == "rcs"),
				container && name == "rcs" && parent != "rcs":
				parents = append(parents, name)
				listSeen = listSeen || name == "rcs"
			case container && (name == "rc" || name == "dns"):
				fields, err := readResourceFields(dec, t)
				if err != nil {
					return err
				}
				if name == "dns" {
					err = s.addDNS(fields)
				} else {
					listSeen = true
					s.report.Records++
					err = s.addRecord(fields, includeDomains)
				}
				if err != nil {
					return err
				}
			default:
				if err := dec.Skip(); err != nil {
					return invalidXML(dec)
				}
			}
		}
	}
	if !listSeen {
		return resourceFailure("RESOURCE_SCHEMA_UNSUPPORTED", "resource-xml", "missing Rcs or Rc resource list")
	}
	if len(s.seen) == 0 && len(s.hosts) == 0 {
		return resourceFailure("RESOURCE_EMPTY", "resource-rules", "no supported rules or static DNS mappings")
	}
	return nil
}

// Field names are case-insensitive and may be attributes or child elements.
// Conflicting values are ambiguous and must never widen access.
func readResourceFields(dec *xml.Decoder, start xml.StartElement) (map[string]string, error) {
	var record struct {
		Children []struct {
			XMLName xml.Name
			Text    string `xml:",chardata"`
		} `xml:",any"`
	}
	if err := dec.DecodeElement(&record, &start); err != nil {
		return nil, invalidXML(dec)
	}
	fields := make(map[string]string)
	add := func(k, v string) error {
		k, v = strings.ToLower(k), strings.TrimSpace(v)
		switch k {
		case "type", "proto", "host", "port", "data", "dnsserver", "server", "servers":
		default:
			return nil
		}
		if old, ok := fields[k]; ok && old != v {
			return resourceFailure("RESOURCE_SCHEMA_UNSUPPORTED", "resource-xml", "conflicting values for "+k)
		}
		fields[k] = v
		return nil
	}
	for _, attr := range start.Attr {
		if attr.Name.Space != "xmlns" {
			if err := add(attr.Name.Local, attr.Value); err != nil {
				return nil, err
			}
		}
	}
	for _, child := range record.Children {
		if err := add(child.XMLName.Local, child.Text); err != nil {
			return nil, err
		}
	}
	return fields, nil
}

func (s *resourceSet) addDNS(fields map[string]string) error {
	s.report.DNSPresent = true
	for _, key := range []string{"dnsserver", "server", "servers"} {
		for _, value := range strings.FieldsFunc(fields[key], listSeparator) {
			ip := net.ParseIP(strings.TrimSpace(value))
			// The EasyConnect stack only sends DNS over IPv4.
			if ip.To4() == nil || ip.IsUnspecified() {
				s.report.InvalidDNS++
				continue
			}
			if !slices.Contains(s.servers, ip.String()) {
				if len(s.servers) >= 16 {
					return resourceFailure("RESOURCE_LIMIT_EXCEEDED", "resource-dns", "more than 16 DNS servers")
				}
				s.servers = append(s.servers, ip.String())
				s.report.DNSServers++
			}
		}
	}
	for _, entry := range strings.Split(fields["data"], ";") {
		if strings.TrimSpace(entry) == "" {
			continue
		}
		// Standard format is id:hostname:address. Some lists omit the id.
		parts := strings.SplitN(entry, ":", 3)
		if len(parts) == 3 {
			parts = parts[1:]
		}
		if len(parts) != 2 {
			s.report.InvalidDNS++
			continue
		}
		name := resourceDomain(parts[0])
		ip := net.ParseIP(strings.TrimSpace(parts[1]))
		if name == "" || ip == nil || ip.IsUnspecified() {
			s.report.InvalidDNS++
			continue
		}
		ips := s.hosts[name]
		if len(ips) == 0 && len(s.hosts) >= 4096 {
			return resourceFailure("RESOURCE_LIMIT_EXCEEDED", "resource-dns", "more than 4096 static DNS names")
		}
		if !slices.ContainsFunc(ips, ip.Equal) {
			if len(ips) >= 32 {
				return resourceFailure("RESOURCE_LIMIT_EXCEEDED", "resource-dns", "more than 32 addresses for one DNS name")
			}
			s.hosts[name] = append(ips, ip)
			s.report.Hosts = len(s.hosts)
		}
	}
	return nil
}
