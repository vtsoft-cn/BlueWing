package atrust

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"time"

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
	return openTLS(ctx, dialer, network, address, config, bluewing.ATrustTunnelTLS)
}

type tunnelPolicy func(string) (*tls.Config, func(tls.ConnectionState) error)

// The tunnel endpoint can differ from the login gateway. Keep it available
// for trust decisions without rewriting the TLS library's error.
type TunnelTLSError struct {
	Address string
	Cause   error
}

func (e *TunnelTLSError) Error() string { return e.Cause.Error() }
func (e *TunnelTLSError) Unwrap() error { return e.Cause }

func openTLS(ctx context.Context, dialer client.UnderlayDialer, network, address string, config *tls.Config, policy tunnelPolicy) (*tls.Conn, error) {
	if dialer == nil {
		return nil, errors.New("underlay dialer is required")
	}
	rawConn, err := dialer.DialContext(ctx, network, address)
	if err != nil {
		return nil, &transportError{err}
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
		config, verifyPeer = policy(address)
	}
	tlsConn := tls.Client(rawConn, config)
	err = tlsConn.HandshakeContext(ctx)
	if err != nil && (errors.Is(err, context.DeadlineExceeded) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.As(err, new(*net.OpError))) {
		err = &transportError{err}
	}
	if err == nil && verifyPeer != nil {
		err = verifyPeer(tlsConn.ConnectionState())
	}
	if err != nil {
		_ = rawConn.Close()
		return nil, &TunnelTLSError{Address: address, Cause: err}
	}
	return tlsConn, nil
}

// Only pre-authentication transport failures are eligible for failover.
// Certificate/pin failures and application errors must reach the caller.
type transportError struct{ error }

func (e *transportError) Unwrap() error { return e.error }

func (c *Client) dialNodeTLS(parent context.Context, group string) (*tls.Conn, string, error) {
	if err := c.lifecycleCtx.Err(); err != nil {
		return nil, "", err
	}
	if err := parent.Err(); err != nil {
		return nil, "", err
	}
	group = resolveGroup(c.NodeGroups, c.MajorNodeGroup, group)
	nodes := c.candidates(group)
	if nodes.primary == "" {
		c.requestProbe(false)
		return nil, "", fmt.Errorf("no available aTrust node for group %q", group)
	}
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	stop := context.AfterFunc(c.lifecycleCtx, cancel)
	defer stop()
	dial := func(attempt context.Context, address string) (*tls.Conn, error) {
		conn, err := dialTLSContext(attempt, c.underlayDialer, "tcp", address, tunnelTLSConfig(c.tlsKeyLogWriter))
		if err == nil && (attempt.Err() != nil || c.lifecycleCtx.Err() != nil) {
			_ = conn.NetConn().Close()
			if err = attempt.Err(); err == nil {
				err = c.lifecycleCtx.Err()
			}
			return nil, err
		}
		return conn, err
	}

	// Reserve half of the caller's remaining budget for a known backup.
	first := ctx
	if nodes.backup != "" {
		deadline, _ := ctx.Deadline()
		var done context.CancelFunc
		first, done = context.WithTimeout(ctx, time.Until(deadline)/2)
		defer done()
	}
	conn, err := dial(first, nodes.primary)
	if err == nil {
		return conn, nodes.primary, nil
	}
	var transport *transportError
	if !errors.As(err, &transport) || errors.Is(parent.Err(), context.Canceled) || c.lifecycleCtx.Err() != nil {
		return nil, "", err
	}
	c.requestProbe(false)
	if nodes.backup == "" || ctx.Err() != nil {
		return nil, "", err
	}
	conn, err = dial(ctx, nodes.backup)
	if err != nil {
		return nil, "", err
	}
	// A newer health result takes precedence over this in-flight attempt.
	c.monitor.mu.Lock()
	if current := c.monitor.routes[group]; current.nodePair == nodes {
		current.primary, current.backup = current.backup, current.primary
		c.monitor.routes[group] = current
	}
	c.monitor.mu.Unlock()
	return conn, nodes.backup, nil
}
