package main

import (
	"encoding/json"
	"io"
	"net/netip"
	"os"

	"github.com/sagernet/sing-box/experimental/bluewingquality"
	"github.com/sagernet/sing-box/option"
	SJ "github.com/sagernet/sing/common/json"
	"github.com/sagernet/sing/service"
	"github.com/spf13/cobra"
)

func init() {
	commandTools.AddCommand(&cobra.Command{Use: "quality", Short: "Measure a single public node", Args: cobra.NoArgs,
		Run: func(_ *cobra.Command, _ []string) {
			var input struct {
				Kind     string
				Config   json.RawMessage
				Excluded []netip.Prefix
			}
			var result = bluewingquality.Sample{Stage: "prepare", Failure: "config"}
			if json.NewDecoder(io.LimitReader(os.Stdin, 16<<20)).Decode(&input) == nil {
				ctx := service.ExtendContext(globalCtx)
				if options, err := SJ.UnmarshalExtendedContext[option.Options](ctx, input.Config); err == nil {
					result = bluewingquality.Measure(ctx, options, input.Kind, input.Excluded)
				}
			}
			_ = json.NewEncoder(os.Stdout).Encode(result)
		}})
}
