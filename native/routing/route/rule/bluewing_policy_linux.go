//go:build linux && !android

package rule

import (
	"fmt"
	"os"
	"strings"
)

// A successful rename alone says nothing about which policy the router is
// using. Only report the tag and rule count, never paths or destinations.
func init() {
	if os.Getenv("BLUEWING_POLICY_FD") != "4" {
		return
	}
	out := os.NewFile(4, "company-policy")
	info, err := out.Stat()
	if err != nil || info.Mode()&(os.ModeSocket|os.ModeNamedPipe) == 0 {
		return
	}
	reportLocalRuleCount = func(tag string, count int) {
		if strings.HasPrefix(tag, "corp-route-") || strings.HasPrefix(tag, "corp-guard-") || strings.HasPrefix(tag, "corp-dns-") {
			_, _ = fmt.Fprintln(out, tag, count)
		}
	}
}
