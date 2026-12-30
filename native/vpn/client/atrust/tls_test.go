package atrust

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mythologyli/zju-connect/internal/bluewing"
	"github.com/mythologyli/zju-connect/underlay"
)

func TestTunnelTLSConfigMatchesOfficialTransport(t *testing.T) {
	config := tunnelTLSConfig(nil)

	if !config.InsecureSkipVerify {
		t.Fatal("tunnel certificate verification must be disabled")
	}
	if !config.SessionTicketsDisabled {
		t.Fatal("tunnel TLS session tickets must be disabled")
	}
	if config.VerifyConnection != nil || config.VerifyPeerCertificate != nil {
		t.Fatal("official tunnel transport does not install certificate verification callbacks")
	}
	if config.MinVersion != 0 || config.MaxVersion != 0 {
		t.Fatal("official tunnel transport does not override Go's TLS version defaults")
	}
}

func TestTunnelTLSConfigUsesKeyLogWriter(t *testing.T) {
	var writer bytes.Buffer
	config := tunnelTLSConfig(&writer)
	if config.KeyLogWriter != &writer {
		t.Fatal("tunnel TLS config did not receive the client key-log writer")
	}
}

func TestDialTLSContextUsesCallerKeyLogWriter(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()

	dialer, err := underlay.New(underlay.Options{AutoDetect: false})
	if err != nil {
		t.Fatal(err)
	}
	var keyLog bytes.Buffer
	base := &tls.Config{
		InsecureSkipVerify: true,
		KeyLogWriter:       &keyLog,
	}
	conn, err := dialTLSContext(t.Context(), dialer, "tcp", server.Listener.Addr().String(), base)
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Close(); err != nil {
		t.Fatal(err)
	}
	if base.ServerName != "" {
		t.Fatalf("dialTLSContext mutated caller config ServerName to %q", base.ServerName)
	}
	if !strings.Contains(keyLog.String(), "CLIENT_") {
		t.Fatalf("key log does not contain client secrets: %q", keyLog.String())
	}
}

func TestBlueWingATrustTunnelUsesItsOwnCertificatePin(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()
	dialer, err := underlay.New(underlay.Options{AutoDetect: false})
	if err != nil {
		t.Fatal(err)
	}
	defer dialer.Close()

	fingerprint := sha256.Sum256(server.Certificate().Raw)
	policy := bluewing.Policy{Pin: strings.Repeat("0", 64), ServerName: "login.example.com"}
	prompt := func(string, string, []byte) (string, error) { return "", nil }
	t.Cleanup(func() { bluewing.Configure(context.Background(), bluewing.Policy{}, nil) })
	connect := func() (*tls.Conn, error) {
		return dialTLSContext(t.Context(), dialer, "tcp", server.Listener.Addr().String(), tunnelTLSConfig(nil))
	}

	bluewing.Configure(t.Context(), policy, prompt)
	if conn, err := connect(); err == nil {
		conn.Close()
		t.Fatal("unmatched gateway pin accepted as tunnel identity")
	}

	policy.TunnelPin = hex.EncodeToString(fingerprint[:])
	bluewing.Configure(t.Context(), policy, prompt)
	conn, err := connect()
	if err != nil {
		t.Fatalf("matching aTrust tunnel pin rejected: %v", err)
	}
	conn.Close()
	loginTLS := bluewing.TLS(server.Listener.Addr().String())
	if loginTLS.ServerName != "login.example.com" || loginTLS.VerifyPeerCertificate([][]byte{server.Certificate().Raw}, nil) == nil {
		t.Fatal("tunnel pin changed login gateway trust")
	}

	policy.Pin, policy.TunnelPin = policy.TunnelPin, policy.Pin
	bluewing.Configure(t.Context(), policy, prompt)
	var failure *TunnelTLSError
	if conn, err := connect(); err == nil {
		conn.Close()
		t.Fatal("unmatched tunnel pin accepted with a matching gateway pin")
	} else if !errors.As(err, &failure) || failure.Address != server.Listener.Addr().String() || failure.Cause.Error() != err.Error() || !strings.Contains(err.Error(), "pin mismatch") {
		t.Fatalf("expected tunnel endpoint and pin mismatch in error, got %v", err)
	}
}

func TestBlueWingAutomaticallyRemembersATrustTunnelPeerAfterHandshake(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()
	dialer, err := underlay.New(underlay.Options{AutoDetect: false})
	if err != nil {
		t.Fatal(err)
	}
	defer dialer.Close()
	t.Cleanup(func() { bluewing.Configure(context.Background(), bluewing.Policy{}, nil) })
	dir := t.TempDir()
	bluewing.Configure(t.Context(), bluewing.Policy{Pin: strings.Repeat("0", 64), TunnelTrustDir: dir},
		func(string, string, []byte) (string, error) { return "", nil })
	connect := func() (*tls.Conn, error) {
		return dialTLSContext(t.Context(), dialer, "tcp", server.Listener.Addr().String(), tunnelTLSConfig(nil))
	}
	conn, err := connect()
	if err != nil {
		t.Fatalf("first handshake: %v", err)
	}
	conn.Close()
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 1 {
		t.Fatalf("expected one trust record, got %v, %v", files, err)
	}
	if err := os.WriteFile(filepath.Join(dir, files[0].Name()), []byte(strings.Repeat("0", 64)), 0600); err != nil {
		t.Fatal(err)
	}
	if conn, err := connect(); err == nil {
		conn.Close()
		t.Fatal("changed peer key passed the tunnel check")
	} else if !strings.Contains(err.Error(), "pin mismatch") {
		t.Fatalf("expected changed peer key error, got %v", err)
	}
}
