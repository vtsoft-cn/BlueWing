package softether

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"testing"
	"time"
)

// Only the Linux integration suite runs this single-use loopback server.
// The application and its shipped VPN binary have no mock mode.
func TestWebGateway(t *testing.T) {
	if os.Getenv("BLUEWING_WEB_FIXTURE") != "1" {
		t.Skip("started by the packaged web smoke test")
	}
	config, cert := testGatewayCertificate(t, false, 60*time.Second)
	if err := json.NewEncoder(os.Stdout).Encode(map[string]any{
		"port": config.Port,
		"pin":  fmt.Sprintf("%x", sha256.Sum256(cert)),
	}); err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, os.Stdin)
}
