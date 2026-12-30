package auth

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mythologyli/zju-connect/client"
)

func TestOriginalGatewayReasonAndStage(t *testing.T) {
	const original = "  login failed: 证书已过期\n    via: GW-1, code abc  "
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"code": 75500503, "message": original, "data": map[string]string{"ticket": "not-the-message"}})
	}))
	defer server.Close()
	s := newTLSTestSession(server)
	_, err := s.authCheck()
	var failure *client.GatewayError
	if !errors.As(err, &failure) || err.Error() != original || failure.Stage != "authCheck" || failure.ServerCode != "75500503" {
		t.Fatalf("authCheck lost evidence: %#v", err)
	}
	_, _, err = s.authConfig(false, true)
	if !errors.As(err, &failure) || err.Error() != original || failure.Stage != "authConfig" || failure.ServerCode != "75500503" {
		t.Fatalf("authConfig lost evidence: %#v", err)
	}
}

func TestGatewayDoesNotReplaceBodyReadErrorWithJSONParseError(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "100")
		w.Write([]byte("{"))
	}))
	defer server.Close()
	_, err := newTLSTestSession(server).authCheck()
	if err == nil || err.Error() != "unexpected EOF" {
		t.Fatalf("lost response error: %v", err)
	}
}
