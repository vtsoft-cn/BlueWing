package trafficcontrol

import (
	"maps"
	"path/filepath"
	"strings"

	C "github.com/sagernet/sing-box/constant"

	"github.com/gofrs/uuid/v5"
)

type AppTraffic struct {
	Upload   int64 `json:"upload"`
	Download int64 `json:"download"`
}

func addAppTraffic(apps map[string]AppTraffic, metadata *TrackerMetadata) {
	var name string // Empty key keeps unattributed bytes in the same totals.
	if owner := metadata.Metadata.ProcessInfo; owner != nil && owner.ProcessPath != "" {
		name = strings.ToLower(filepath.Base(owner.ProcessPath))
	}
	totals := apps[name]
	totals.Upload += metadata.Upload.Load()
	totals.Download += metadata.Download.Load()
	apps[name] = totals
}

// AppTotals includes transfers that both started and finished between polls.
// Hold the same lock as leave/Clear so a connection is counted exactly once
// as it moves from live to recently closed to archived.
func (m *Manager) AppTotals() (map[string]AppTraffic, int) {
	m.closedConnectionsAccess.Lock()
	defer m.closedConnectionsAccess.Unlock()
	apps := maps.Clone(m.archived)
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
