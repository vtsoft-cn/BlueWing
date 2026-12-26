package bluewing

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const systemTunnelTrust = "system"

var tunnelTrustMu sync.Mutex

// The caller checks the peer after the handshake proves possession of the key
// and before it sends the aTrust session ID or opens the tunnel to traffic.
func ATrustTunnelTLS(address string) (*tls.Config, func(tls.ConnectionState) error) {
	return tunnelTLS(address, true)
}

// A background probe may validate trust, but must never enroll a new peer.
func ATrustProbeTLS(address string) (*tls.Config, func(tls.ConnectionState) error) {
	return tunnelTLS(address, false)
}

func tunnelTLS(address string, remember bool) (*tls.Config, func(tls.ConnectionState) error) {
	mu.RLock()
	p := policy
	mu.RUnlock()
	if p.TunnelPin != "" {
		return tlsForPolicy(address, Policy{Pin: p.TunnelPin}), nil
	}
	if p.TunnelTrustDir == "" || p.CAPEM != "" {
		return tlsForPolicy(address, p), nil
	}
	config := tlsForPolicy(address, Policy{})
	config.InsecureSkipVerify = true
	endpoint := sha256.Sum256([]byte(strings.ToLower(address)))
	file := filepath.Join(p.TunnelTrustDir, hex.EncodeToString(endpoint[:])+".peer")
	return config, func(state tls.ConnectionState) error {
		return verifyTunnelPeer(file, config.ServerName, config.RootCAs, state.PeerCertificates, remember)
	}
}

func verifyTunnelPeer(file, name string, roots *x509.CertPool, certificates []*x509.Certificate, remember bool) error {
	if len(certificates) == 0 {
		return errors.New("TLS_UNTRUSTED: no tunnel certificate")
	}
	leaf := certificates[0]
	now := time.Now()
	if now.Before(leaf.NotBefore) || now.After(leaf.NotAfter) {
		return errors.New("TLS_UNTRUSTED: tunnel certificate is outside its validity period")
	}
	key := sha256.Sum256(leaf.RawSubjectPublicKeyInfo)
	fingerprint := hex.EncodeToString(key[:])

	tunnelTrustMu.Lock()
	defer tunnelTrustMu.Unlock()
	stored, err := os.ReadFile(file)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("cannot read tunnel trust: %w", err)
	}
	if err == nil && string(stored) != systemTunnelTrust {
		if string(stored) == fingerprint {
			return nil
		}
		return errors.New("TLS_UNTRUSTED: tunnel public key pin mismatch")
	}

	intermediates := x509.NewCertPool()
	for _, cert := range certificates[1:] {
		intermediates.AddCert(cert)
	}
	options := x509.VerifyOptions{DNSName: name, Roots: roots, Intermediates: intermediates, CurrentTime: now}
	_, systemErr := leaf.Verify(options)
	if string(stored) == systemTunnelTrust {
		return systemErr
	}
	if systemErr == nil {
		if !remember {
			return nil
		}
		return rememberTunnelPeer(file, systemTunnelTrust)
	}
	if !bytes.Equal(leaf.RawSubject, leaf.RawIssuer) || leaf.CheckSignature(leaf.SignatureAlgorithm, leaf.RawTBSCertificate, leaf.Signature) != nil {
		return systemErr
	}
	options.DNSName = ""
	options.Roots = x509.NewCertPool()
	options.Roots.AddCert(leaf)
	if _, err := leaf.Verify(options); err != nil {
		return err
	}
	if !remember {
		return nil
	}
	return rememberTunnelPeer(file, fingerprint)
}

func rememberTunnelPeer(file, trust string) error {
	dir := filepath.Dir(file)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return fmt.Errorf("cannot create tunnel trust directory: %w", err)
	}
	temp, err := os.CreateTemp(dir, "peer-*.tmp")
	if err != nil {
		return fmt.Errorf("cannot create tunnel trust record: %w", err)
	}
	defer os.Remove(temp.Name())
	_, writeErr := temp.WriteString(trust)
	if err := errors.Join(writeErr, temp.Close()); err != nil {
		return fmt.Errorf("cannot write tunnel trust record: %w", err)
	}
	if err := os.Rename(temp.Name(), file); err != nil {
		return fmt.Errorf("cannot save tunnel trust record: %w", err)
	}
	return nil
}
