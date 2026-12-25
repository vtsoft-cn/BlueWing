package trafficcontrol

import (
	"maps"
	"path/filepath"
	"regexp"
	"strings"

	C "github.com/sagernet/sing-box/constant"

	"github.com/gofrs/uuid/v5"
)

// Only accept locally generated outlet IDs. Never return a rule string,
// destination, account, process path or an arbitrary outbound label.
var outletID = regexp.MustCompile(`^(?:node-|corp-out-|corp-packet-|rule-(?:fresh|pool)-)[a-zA-Z0-9_-]{1,128}$`)

func summaryOutlet(metadata *TrackerMetadata) string {
	if metadata.OutboundType == C.TypeDNS {
		return "dns"
	}
	tag := metadata.Outbound
	// Protocol pairs wrap the configured node in a selector. Its TCP child
	// has a generated transport name. Attribute it to the original node while
	// keeping a separately selected UDP fallback on its own node.
	if id, ok := strings.CutPrefix(tag, "transport-tcp-"); ok {
		tag = "node-" + id
	}
	switch tag {
	case "direct", "site-direct", "block", "corp-private-out", "vpn-wg", "vpn-corp", "adaptive-public", "proxy":
		return tag
	}
	if outletID.MatchString(tag) {
		return tag
	}
	return "other"
}

type PathTraffic struct {
	Upload   int64 `json:"upload"`
	Download int64 `json:"download"`
	Active   int   `json:"active"`
	Matched  bool  `json:"matched,omitempty"`
	Final    bool  `json:"final,omitempty"`
}

type AppTraffic struct {
	Paths    map[string]PathTraffic `json:"paths"`
	Upload   int64                  `json:"upload"`
	Download int64                  `json:"download"`
}

func addAppTraffic(apps map[string]AppTraffic, metadata *TrackerMetadata) {
	var name string // Empty key keeps unattributed bytes in the same totals.
	if owner := metadata.Metadata.ProcessInfo; owner != nil && owner.ProcessPath != "" {
		name = strings.ToLower(filepath.Base(owner.ProcessPath))
	}
	totals := apps[name]
	// Read each counter once. A live stream can advance between loads.
	upload, download := metadata.Upload.Load(), metadata.Download.Load()
	totals.Upload += upload
	totals.Download += download
	if totals.Paths == nil {
		totals.Paths = make(map[string]PathTraffic)
	}
	tag := summaryOutlet(metadata)
	path := totals.Paths[tag]
	path.Upload += upload
	path.Download += download
	if metadata.ClosedAt.IsZero() && metadata.OutboundType != C.TypeDNS {
		path.Active++
	}
	path.Matched = path.Matched || metadata.Rule != nil
	path.Final = path.Final || metadata.Rule == nil
	totals.Paths[tag] = path
	apps[name] = totals
}

// AppTotals includes transfers that both started and finished between polls.
// Hold the same lock as leave/Clear so a connection is counted exactly once
// as it moves from live to recently closed to archived.
func (m *Manager) AppTotals() (map[string]AppTraffic, int) {
	m.closedConnectionsAccess.Lock()
	defer m.closedConnectionsAccess.Unlock()
	// Maps in previously returned snapshots must not share storage with
	// the archive or live traffic will be counted again on the next poll.
	apps := make(map[string]AppTraffic, len(m.archived))
	for name, totals := range m.archived {
		totals.Paths = maps.Clone(totals.Paths)
		apps[name] = totals
	}
	for element := m.closedConnections.Front(); element != nil; element = element.Next() {
		addAppTraffic(apps, &element.Value)
	}
	active := 0
	m.connections.Range(func(_ uuid.UUID, tracker Tracker) bool {
		metadata := tracker.Metadata()
		addAppTraffic(apps, metadata)
		if metadata.OutboundType != C.TypeDNS {
			active++
		}
		return true
	})
	return apps, active
}
