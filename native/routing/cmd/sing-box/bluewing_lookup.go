package main

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/sagernet/sing-box/experimental/bluewingrules"
	"github.com/spf13/cobra"
)

func init() {
	// The application supplies local SRS paths, never a URL. No router,
	// external resolver, user configuration or company profile is needed.
	commandTools.AddCommand(&cobra.Command{Use: "local-rules", Short: "Check local BlueWing rules without DNS", Args: cobra.NoArgs,
		Run: func(_ *cobra.Command, _ []string) {
			var input struct {
				Target string
				Files  map[string]string
			}
			matches := map[string]bool{}
			if json.NewDecoder(io.LimitReader(os.Stdin, 32<<10)).Decode(&input) == nil && len(input.Target) > 0 && len(input.Target) <= 253 {
				for _, tag := range []string{"geosite-cn", "geosite-category-ads-all", "geoip-cn", "geoip-private"} {
					path := input.Files[tag]
					if filepath.Base(path) != tag+".srs" {
						continue
					}
					fp, err := os.Open(path)
					if err != nil {
						continue
					}
					match, err := bluewingrules.Match(tag, fp, strings.ToLower(input.Target))
					fp.Close()
					if err == nil {
						matches[tag] = match
					}
				}
			}
			_ = json.NewEncoder(os.Stdout).Encode(matches)
		}})
}
