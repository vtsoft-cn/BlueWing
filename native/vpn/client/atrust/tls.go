package atrust

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/internal/bluewing"
)

func tlsConfig(config *tls.Config, keyLogWriter io.Writer) *tls.Config {
	if config == nil {
		config = &tls.Config{}
	} else {
		config = config.Clone()
	}
	if keyLogWriter != nil {
		config.KeyLogWriter = keyLogWriter
	}
	return config
}

// tunnelTLSConfig mirrors the official client's standard TLS transport.
func tunnelTLSConfig(keyLogWriter io.Writer) *tls.Config {
	return tlsConfig(&tls.Config{
		InsecureSkipVerify:     true,
		SessionTicketsDisabled: true,
	}, keyLogWriter)
}

func dialTLSContext(ctx context.Context, dialer client.UnderlayDialer, network, address string, config *tls.Config) (*tls.Conn, error) {
	if dialer == nil {
		return nil, errors.New("underlay dialer is required")
	}
	rawConn, err := dialer.DialContext(ctx, network, address)
	if err != nil {
		return nil, err
	}
	if config == nil {
		config = &tls.Config{}
	} else {
		config = config.Clone()
	}
	if config.ServerName == "" {
		host, _, splitErr := net.SplitHostPort(address)
		if splitErr == nil {
			config.ServerName = host
		}
	}
	var verifyPeer func(tls.ConnectionState) error
	if bluewing.Enabled() {
		config, verifyPeer = bluewing.ATrustTunnelTLS(address)
	}
	tlsConn := tls.Client(rawConn, config)
	err = tlsConn.HandshakeContext(ctx)
	if err == nil && verifyPeer != nil {
		err = verifyPeer(tlsConn.ConnectionState())
	}
	if err != nil {
		_ = rawConn.Close()
		return nil, fmt.Errorf("aTrust tunnel TLS failed for %s: %w", address, err)
	}
	return tlsConn, nil
}
