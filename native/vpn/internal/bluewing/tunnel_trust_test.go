package bluewing

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testTunnelCertificate(t *testing.T, key ed25519.PrivateKey, serial int64) *x509.Certificate {
	t.Helper()
	now := time.Now()
	template := &x509.Certificate{
		SerialNumber: big.NewInt(serial), Subject: pkix.Name{CommonName: "sdp.example"},
		DNSNames: []string{"sdp.example"}, NotBefore: now.Add(-time.Hour), NotAfter: now.Add(time.Hour),
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	raw, err := x509.CreateCertificate(rand.Reader, template, template, key.Public(), key)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(raw)
	if err != nil {
		t.Fatal(err)
	}
	return cert
}

func TestTunnelTrustRemembersAKnownKeyForEachNode(t *testing.T) {
	_, firstKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	_, otherKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	first := testTunnelCertificate(t, firstKey, 1)
	renewed := testTunnelCertificate(t, firstKey, 2)
	other := testTunnelCertificate(t, otherKey, 3)
	dir := t.TempDir()
	file := filepath.Join(dir, "first.peer")
	roots := x509.NewCertPool()
	if err := verifyTunnelPeer(file, "192.0.2.10", roots, []*x509.Certificate{other}, false); err != nil {
		t.Fatal(err)
	}
	// The first actual connection must still be able to enroll its key.
	for _, cert := range []*x509.Certificate{first, renewed} {
		if err := verifyTunnelPeer(file, "192.0.2.10", roots, []*x509.Certificate{cert}, true); err != nil {
			t.Fatalf("serial %s rejected: %v", cert.SerialNumber, err)
		}
	}
	if err := verifyTunnelPeer(file, "192.0.2.10", roots, []*x509.Certificate{other}, true); err == nil || !strings.Contains(err.Error(), "pin mismatch") {
		t.Fatalf("unexpected result for changed key: %v", err)
	}
	if err := verifyTunnelPeer(file, "192.0.2.10", roots, []*x509.Certificate{other}, false); err == nil {
		t.Fatal("probe ignored enrolled identity")
	}
	if err := verifyTunnelPeer(filepath.Join(dir, "other.peer"), "192.0.2.11", roots, []*x509.Certificate{other}, true); err != nil {
		t.Fatalf("second node must enroll independently: %v", err)
	}

	trustedFile := filepath.Join(dir, "verified.peer")
	roots.AddCert(first)
	if err := verifyTunnelPeer(trustedFile, "sdp.example", roots, []*x509.Certificate{first}, true); err != nil {
		t.Fatal(err)
	}
	if contents, err := os.ReadFile(trustedFile); err != nil || string(contents) != systemTunnelTrust {
		t.Fatalf("expected system trust, got %q, %v", contents, err)
	}
	if err := verifyTunnelPeer(trustedFile, "sdp.example", roots, []*x509.Certificate{other}, true); err == nil {
		t.Fatal("a system-trusted node must not switch to first-use trust")
	}
}
