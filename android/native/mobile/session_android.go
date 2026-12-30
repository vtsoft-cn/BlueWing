package mobile

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/client/atrust"
	"github.com/mythologyli/zju-connect/client/atrust/auth"
	easy "github.com/mythologyli/zju-connect/client/easyconnect"
	"github.com/mythologyli/zju-connect/client/softether"
	bridge "github.com/mythologyli/zju-connect/internal/bluewing"
	"github.com/mythologyli/zju-connect/mobile/traffic"
)

type Platform interface {
	Protect(fd int32) bool
	Owner(protocol int32, local string, localPort int32, remote string, remotePort int32) int32
	Challenge(kind, title string, image []byte) (string, error)
	RecordHTTP(payload string)
	Report(step, message string)
}

type protectedDialer struct{ *net.Dialer }

func (protectedDialer) ExcludeIP(net.IP) {}

type Session struct {
	ctx           context.Context
	cancel        context.CancelCauseFunc
	mu            sync.Mutex
	client        client.Client
	closeClient   func()
	protectedDial dnsDial
	meter         *traffic.Meter
	platform      Platform
	once          sync.Once
	tunnel        io.ReadWriteCloser
}

func NewSession() *Session {
	ctx, cancel := context.WithCancelCause(context.Background())
	return &Session{ctx: ctx, cancel: cancel}
}

// Android allows one BlueWing TUN. Its service serializes shutdown and
// connection setup so that the authentication bridge belongs to one attempt.
func (s *Session) Connect(protocol, host string, port int, domain, user, password, caPEM string, radius, full bool, platform Platform) error {
	if platform == nil || port < 1 || port > 65535 || host == "" || user == "" {
		return errors.New("a valid VPN profile is required")
	}
	if caPEM != "" && !x509.NewCertPool().AppendCertsFromPEM([]byte(caPEM)) {
		return errors.New("invalid gateway CA certificate")
	}
	dialer := protectedDialer{&net.Dialer{Timeout: 20 * time.Second, KeepAlive: 30 * time.Second, Control: func(_, _ string, raw syscall.RawConn) error {
		var protected bool
		if err := raw.Control(func(fd uintptr) { protected = platform.Protect(int32(fd)) }); err != nil {
			return err
		}
		if !protected {
			return errors.New("Android refused to protect the VPN gateway socket")
		}
		return nil
	}}}
	s.mu.Lock()
	if s.client != nil || s.ctx.Err() != nil {
		s.mu.Unlock()
		return errors.New("VPN session already started or closed")
	}
	s.protectedDial = dialer.DialContext
	s.meter = traffic.New(platform.Owner)
	s.platform = platform
	bridge.Configure(s.ctx, bridge.Policy{CAPEM: caPEM}, func(kind, title string, image []byte) (string, error) {
		if cause := context.Cause(s.ctx); cause != nil {
			return "", cause
		}
		if len(image) > 1024*1024 {
			return "", errors.New("challenge image too large")
		}
		return platform.Challenge(kind, title, image)
	})
	bridge.SetDiagnostics(func(data map[string]any) {
		if s.ctx.Err() != nil {
			return
		}
		if exchange, ok := data["exchange"]; ok && full {
			b, err := json.Marshal(exchange)
			if err == nil && len(b) <= 64<<20 {
				platform.RecordHTTP(string(b))
			}
		}
		platform.Report("HTTP", fmt.Sprintf("%v %v · %v · %v ms", data["method"], data["stage"], data["status"], data["durationMs"]))
	}, full)
	var setup func() error
	switch protocol {
	case "softether":
		method := softether.AuthPassword
		if radius {
			method = softether.AuthPlainPassword
		}
		sc := softether.NewClient(softether.Config{Server: host, Port: port, Hub: domain, Username: user, Password: password,
			AuthType: method, TLS: bridge.TLS(host), DialContext: dialer.DialContext, MaxConnections: 1})
		s.client = sc
		s.closeClient = sc.Close
		setup = func() error { return sc.Setup(s.ctx) }
	case "easyconnect":
		ec := easy.NewClient(easy.Options{Server: net.JoinHostPort(host, strconv.Itoa(port)),
			Auth: easy.AuthOptions{Username: user, Password: password}, UnderlayDialer: dialer,
			Resources: easy.ResourceOptions{Fetch: true, IncludeDomains: true, Report: func(r easy.ResourceReport) {
				data, _ := json.Marshal(r)
				platform.Report("resources", string(data))
			}},
		})
		s.client = ec
		s.closeClient = ec.Close
		setup = ec.Setup
	case "atrust":
		ac := atrust.NewClient(atrust.ClientOptions{
			UnderlayDialer: dialer, Context: s.ctx,
			OnHealth: func(health atrust.Health) {
				if data, err := json.Marshal(health); err == nil && s.ctx.Err() == nil {
					platform.Report("atrust-health", string(data))
				}
			},
			OnSessionExpired: func(reason error) { s.cancel(reason) },
		})
		s.client = ac
		s.closeClient = ac.Close
		setup = func() error {
			_, err := ac.Setup(atrust.SetupOptions{ServerAddress: host, ServerPort: port,
				ChooseLogin: func(entries []auth.AuthInfo) (int, error) {
					if err := context.Cause(s.ctx); err != nil {
						return 0, err
					}
					if len(entries) > 128 {
						return 0, fmt.Errorf("too many aTrust login entries: %d", len(entries))
					}
					// Only labels and domains reach the chooser, never login URLs.
					names := make([][2]string, len(entries))
					for i, entry := range entries {
						names[i] = [2]string{entry.AuthName, entry.LoginDomain}
					}
					data, err := json.Marshal(names)
					if err != nil {
						return 0, err
					}
					answer, err := platform.Challenge("login-domain", "选择登录方式", data)
					if err != nil {
						return 0, err
					}
					if err := context.Cause(s.ctx); err != nil {
						return 0, err
					}
					return strconv.Atoi(answer)
				},
				LoginMethod:              auth.PasswordLogin{Username: user, Password: password, Domain: domain},
				BestNodesRefreshInterval: time.Minute, SessionRefreshInterval: atrust.DefaultSessionInterval})
			return err
		}
	default:
		s.mu.Unlock()
		return errors.New("unsupported company protocol")
	}
	s.mu.Unlock()
	if err := setup(); err != nil {
		s.Close()
		return s.connectionFailure(err)
	}
	if cause := context.Cause(s.ctx); cause != nil {
		return s.connectionFailure(cause)
	}
	platform.Report("authenticated", "网关认证通过，准备数据隧道")
	tunnel, err := s.client.NewL3Conn()
	if err != nil {
		s.Close()
		return s.connectionFailure(err)
	}
	s.mu.Lock()
	s.tunnel = tunnel
	s.mu.Unlock()
	if err = context.Cause(s.ctx); err != nil {
		_ = tunnel.Close()
		return s.connectionFailure(err)
	}
	return nil
}

// gomobile turns errors into a single string. Log the protocol fields
// separately, so that the error string remains the original gateway text.
func (s *Session) connectionFailure(err error) error {
	var rejection *client.GatewayError
	var resource *client.ResourceError
	var tunnel *atrust.TunnelTLSError
	var stage, code string
	switch {
	case errors.As(err, &tunnel):
		stage, err = "aTrust tunnel TLS · "+tunnel.Address, tunnel
	case errors.As(err, &rejection):
		stage, code, err = rejection.Stage, rejection.ServerCode, rejection
		if rejection.TunnelStatus != 0 {
			stage += fmt.Sprintf(" · 隧道状态 %d", rejection.TunnelStatus)
		}
	case errors.As(err, &resource):
		stage, code, err = resource.Stage, resource.ServerCode, resource
	default:
		return err
	}
	if code != "" {
		stage += " · 代码 " + code
	}
	s.platform.Report("网关", stage)
	return err
}

// Reprobe only wakes the active aTrust monitor. Never start another tunnel.
func (s *Session) Reprobe() bool {
	s.mu.Lock()
	ac, _ := s.client.(*atrust.Client)
	s.mu.Unlock()
	return ac != nil && s.ctx.Err() == nil && ac.RequestProbe()
}

func (s *Session) Stats() string {
	s.mu.Lock()
	m := s.meter
	s.mu.Unlock()
	if m == nil {
		return "{}"
	}
	return m.Snapshot()
}

func (s *Session) GatewayRoutes() string {
	set, err := s.client.IPSet()
	if err != nil || set == nil {
		return ""
	}
	var prefixes []string
	for _, p := range set.Prefixes() {
		prefixes = append(prefixes, p.String())
	}
	return gatewayRoutes(prefixes)
}

func (s *Session) GatewaySuffixes() string {
	domains, err := s.client.DomainResources()
	if err != nil {
		return ""
	}
	var names []string
	for k := range domains {
		suffix := strings.TrimPrefix(strings.TrimPrefix(k, "*."), ".")
		if _, e := parseDNSSuffixes(suffix); e == nil && strings.Contains(suffix, ".") {
			names = append(names, suffix)
		}
	}
	return strings.Join(names, "\n")
}
func (s *Session) Address() (string, error) {
	address, err := s.client.IP()
	if err != nil {
		return "", err
	}
	return address.String(), nil
}

func (s *Session) DNS() (string, error) {
	server, err := s.client.DNSServer()
	if err != nil {
		return "", err
	}
	if _, err := NormalizeRoutes(server + "/32"); err != nil {
		return "", errors.New("gateway did not supply a private IPv4 DNS server")
	}
	return server, nil
}

func VirtualDNSAddress() string { return virtualDNS }

// Forward takes ownership of a detached VpnService file descriptor and blocks
// until either side closes. The caller must establish only company routes.
func (s *Session) Forward(fd int32, companySuffixes, publicServers string) error {
	if fd < 0 {
		return errors.New("invalid Android tunnel descriptor")
	}
	if err := syscall.SetNonblock(int(fd), true); err != nil {
		_ = syscall.Close(int(fd))
		return err
	}
	tun := os.NewFile(uintptr(fd), "android-vpn")
	defer tun.Close()
	defer s.Close()
	stop := context.AfterFunc(s.ctx, func() { _ = tun.Close() })
	defer stop()
	tunnel := s.tunnel
	if tunnel == nil {
		return errors.New("missing L3 connection")
	}
	suffixes, err := parseDNSSuffixes(companySuffixes)
	if err != nil {
		return err
	}
	var localDNS *dnsEndpoint
	if len(suffixes) > 0 {
		server, err := s.DNS()
		if err != nil {
			return err
		}
		address, err := s.client.IP()
		if err != nil {
			return err
		}
		localDNS, err = newDNSEndpoint()
		if err != nil {
			return err
		}
		defer localDNS.close()
		localDNS.serve(s.ctx, splitDNS{
			suffixes: suffixes, companyServers: []string{server},
			publicServers: strings.Fields(publicServers), publicDial: s.protectedDial,
			companyDial: func(ctx context.Context, network, target string) (net.Conn, error) {
				dialer := &net.Dialer{}
				if network == "udp" {
					dialer.LocalAddr = &net.UDPAddr{IP: address}
				} else {
					dialer.LocalAddr = &net.TCPAddr{IP: address}
				}
				return dialer.DialContext(ctx, network, target)
			},
		})
	}
	done := make(chan error, 3)
	pumps := 2
	if localDNS != nil {
		pumps++
		go func() { done <- localDNS.writeReplies(s.ctx, tun) }()
	}
	virtualAddress := netip.MustParseAddr(virtualDNS).As4()
	copyPackets := func(dst io.Writer, src io.Reader, fromAndroid bool) {
		buffer := make([]byte, 65535)
		for {
			n, err := src.Read(buffer)
			if err != nil {
				done <- err
				return
			}
			if n > 0 {
				s.meter.CountPacket(buffer[:n], fromAndroid)
				if fromAndroid && localDNS != nil && n >= 20 && buffer[0]>>4 == 4 &&
					[4]byte(buffer[16:20]) == virtualAddress {
					localDNS.inject(buffer[:n])
					continue
				}
				written, err := dst.Write(buffer[:n])
				if err != nil {
					done <- err
					return
				}
				if written != n {
					done <- io.ErrShortWrite
					return
				}
			}
		}
	}
	s.platform.Report("ready", "数据隧道和路由已就绪")
	go copyPackets(tunnel, tun, true)
	go copyPackets(tun, tunnel, false)
	err = <-done
	s.Close()
	_ = tun.Close()
	for i := 1; i < pumps; i++ {
		<-done
	}
	if cause := context.Cause(s.ctx); errors.Is(cause, auth.ErrSessionExpired) {
		return s.connectionFailure(cause)
	}
	return s.connectionFailure(err)
}

func (s *Session) Close() {
	s.cancel(nil)
	s.once.Do(func() {
		s.mu.Lock()
		done := s.closeClient
		tunnel := s.tunnel
		s.mu.Unlock()
		if tunnel != nil {
			_ = tunnel.Close()
		}
		if done != nil {
			done()
		}
	})
}

// Release callbacks after the worker has exited; the service never overlaps sessions.
func ReleaseBridge() {
	bridge.SetDiagnostics(nil, false)
	bridge.Configure(context.Background(), bridge.Policy{}, nil)
}
