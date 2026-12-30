package atrust

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/client/atrust/auth"
	"github.com/mythologyli/zju-connect/internal/bluewing"
	"github.com/mythologyli/zju-connect/resolve"
)

func TestRejectedResourceIsNotReplacedByEmptyRoutes(t *testing.T) {
	c := &Client{}
	err := c.parseResource([]byte(`{"code":403,"message":"  access denied\n  id=gw-5"}`))
	var failure *client.GatewayError
	if !errors.As(err, &failure) || failure.Stage != "clientResource" || failure.ServerCode != "403" || err.Error() != "  access denied\n  id=gw-5" {
		t.Fatalf("resource gateway error lost: %v", err)
	}
}

// The only IP socket in this test is an httptest server on loopback.
// Tunnel peers live in memory and reject unknown destinations.
type localGateway struct {
	host     string
	cert     tls.Certificate
	mu       sync.Mutex
	down     string
	deny     bool
	hang     chan struct{}
	calls    []string
	sessions []string
}

func (*localGateway) ExcludeIP(net.IP) {}
func (d *localGateway) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	if address == d.host {
		return (&net.Dialer{}).DialContext(ctx, network, address)
	}
	if address != oldEdge && address != otherEdge {
		return nil, errors.New("unexpected destination")
	}
	d.mu.Lock()
	d.calls = append(d.calls, address)
	down, deny, hang := d.down, d.deny, d.hang
	d.mu.Unlock()
	if address == down {
		return nil, errors.New("simulated network loss")
	}
	a, b := net.Pipe()
	go func() {
		defer b.Close()
		b.SetDeadline(time.Now().Add(10 * time.Second))
		conn := tls.Server(b, &tls.Config{Certificates: []tls.Certificate{d.cert}, SessionTicketsDisabled: true})
		var header [7]byte
		if _, err := io.ReadFull(conn, header[:]); err != nil {
			return
		} // probe or rejected certificate
		payload := make([]byte, binary.BigEndian.Uint16(header[5:7]))
		if _, err := io.ReadFull(conn, payload); err != nil {
			return
		}
		var login authRequestSID
		if json.Unmarshal(payload, &login) != nil {
			return
		}
		// Both the IPv4 SOCKS request and the VIP request are ten bytes.
		if _, err := io.CopyN(io.Discard, conn, 10); err != nil {
			return
		}
		d.mu.Lock()
		d.sessions = append(d.sessions, login.Sid)
		d.mu.Unlock()
		if hang != nil {
			close(hang)
			_, _ = io.Copy(io.Discard, conn)
			return
		}
		code := 0
		if deny {
			code = 1
		}
		reply := []byte(fmt.Sprintf(`{"code":%d}`, code))
		packet := append([]byte{5, header[2], 0x53, 0, 0, byte(len(reply))}, reply...)
		if !deny {
			packet = append(packet, 5, 0, 0, 1, 10, 249, 8, 102, 0, 0)
		}
		if _, err := conn.Write(packet); err != nil {
			return
		}
		if !deny {
			_, _ = io.Copy(conn, conn)
		}
	}()
	return a, nil
}

func TestGatewayStartupFailoverAndLongLivedConnections(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/public/manifest":
			io.WriteString(w, `{"code":0,"data":{}}`)
		case "/passport/v1/public/authConfig":
			http.SetCookie(w, &http.Cookie{Name: "sid", Path: "/", Value: "login"})
			io.WriteString(w, `{"code":0,"data":{"isLogin":1}}`)
		case "/passport/v1/user/onlineInfo":
			io.WriteString(w, `{"code":0,"data":{"username":"test"}}`)
		case "/controller/v1/user/clientResource":
			http.SetCookie(w, &http.Cookie{Name: "sid", Path: "/", Value: "after-resource"})
			fmt.Fprintf(w, `{"data":{"appList":{"data":{"config":{"nodeGroupConf":{"majorNodeGroup":{"id":"demo"},"nodeGroupList":[{"id":"demo","addressInfo":[{"address":"bad:port","type":"wan"},{"address":%q,"type":"wan"},{"address":%q,"type":"wan"},{"address":%q,"type":"wan"}]}]}}}}}}`, oldEdge, oldEdge, otherEdge)
		default:
			t.Errorf("unexpected gateway request %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	host := server.Listener.Addr().String()
	name, service, _ := net.SplitHostPort(host)
	port, _ := strconv.Atoi(service)
	cert := server.TLS.Certificates[0]
	finger := sha256.Sum256(server.Certificate().Raw)
	policy := bluewing.Policy{Pin: hex.EncodeToString(finger[:]), TunnelPin: hex.EncodeToString(finger[:])}
	prompt := func(string, string, []byte) (string, error) { return "", errors.New("no interactive login in fixture") }
	bluewing.Configure(t.Context(), policy, prompt)
	defer bluewing.Configure(context.Background(), bluewing.Policy{}, nil)
	d := &localGateway{host: host, cert: cert}
	c := NewClient(ClientOptions{UnderlayDialer: d, Context: t.Context()})
	defer c.Close()
	data, err := c.Setup(SetupOptions{ServerAddress: name, ServerPort: port})
	if err != nil {
		t.Fatal(err)
	}
	var state auth.ClientAuthData
	if json.Unmarshal(data, &state) != nil || len(state.Cookies) != 1 || state.Cookies[0].Value != "after-resource" {
		t.Fatal("saved the old login response instead of the final session")
	}
	pair := c.candidates("demo")
	if pair.primary == "" || pair.backup == "" || pair.primary == pair.backup || len(d.calls) != 7 || len(d.sessions) != 1 || d.sessions[0] != "after-resource" {
		t.Fatalf("invalid initial selection/dials: %+v %v", pair, d.calls)
	}
	ctx := context.WithValue(t.Context(), resolve.ContextKeyDomainResource, client.DomainResource{AppID: "test", NodeGroupID: "demo"})
	destination := &net.TCPAddr{IP: net.IPv4(192, 0, 2, 42), Port: 443}
	tcp, err := c.DialTCP(ctx, destination)
	if err != nil {
		t.Fatal(err)
	}
	defer tcp.Close()
	echo := func(conn net.Conn) {
		t.Helper()
		conn.SetDeadline(time.Now().Add(2 * time.Second))
		if _, err := conn.Write([]byte("ok")); err != nil {
			t.Fatal(err)
		}
		var data [2]byte
		if _, err := io.ReadFull(conn, data[:]); err != nil || string(data[:]) != "ok" {
			t.Fatalf("echo failed: %v", err)
		}
	}
	echo(tcp)
	d.down = pair.primary
	c.setSessionID("rotated")
	next, err := c.DialTCP(ctx, destination)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	if len(d.calls) != 10 || d.calls[8] != pair.primary || d.calls[9] != pair.backup || d.sessions[2] != "rotated" || c.candidates("demo").primary != pair.backup {
		t.Fatalf("new TCP did not recover via backup: %v", d.calls)
	}
	echo(next)
	echo(tcp)
	// Force a different ranking before a new Android-style L3 tunnel.
	c.applyProbe(map[string]nodePair{"demo": pair}, 0)
	l3, err := c.l3Tunnel.getConn("demo")
	if err != nil || l3.addr != pair.backup || d.sessions[3] != "rotated" {
		t.Fatalf("L3 fallback: %v", err)
	}
	c.applyProbe(map[string]nodePair{"demo": pair}, 0)
	if live, err := c.l3Tunnel.getConn("demo"); err != nil || live != l3 {
		t.Fatal("a ranking change closed a healthy L3 tunnel")
	}
	d.down = ""
	d.deny = true
	before := len(d.calls)
	if _, err := c.DialTCP(ctx, destination); err == nil || len(d.calls) != before+1 {
		t.Fatal("authentication denied, but a second peer was tried")
	}
	d.deny = false
	policy.TunnelPin = strings.Repeat("0", 64)
	bluewing.Configure(t.Context(), policy, prompt)
	before = len(d.calls)
	sent := len(d.sessions)
	if _, err := c.DialTCP(ctx, destination); err == nil || !strings.Contains(err.Error(), "pin mismatch") || len(d.calls) != before+1 || len(d.sessions) != sent {
		t.Fatal("identity mismatch was retried or sent session data")
	}
	if found, err := c.probeNodes(ctx); len(found) != 0 || err == nil || !strings.Contains(err.Error(), "pin mismatch") {
		t.Fatal("untrusted peers were considered healthy")
	}
	echo(tcp)
}

func TestDisconnectInterruptsBlockedTunnelAuthentication(t *testing.T) {
	server := httptest.NewTLSServer(http.NotFoundHandler())
	defer server.Close()
	for _, kind := range []string{"TCP", "L3"} {
		t.Run(kind, func(t *testing.T) {
			d := &localGateway{cert: server.TLS.Certificates[0], hang: make(chan struct{})}
			c := NewClient(ClientOptions{UnderlayDialer: d, Context: t.Context()})
			defer c.Close()
			c.MajorNodeGroup = "demo"
			c.NodeGroups = map[string]NodeGroup{"demo": {WAN: []string{oldEdge, otherEdge}}}
			c.applyProbe(map[string]nodePair{"demo": {primary: oldEdge, backup: otherEdge}}, 0)
			ready := make(chan error, 1)
			if kind == "L3" {
				c.setIP(net.IPv4(192, 0, 2, 9))
				tunnel, err := NewL3Tunnel(c)
				if err != nil {
					t.Fatal(err)
				}
				c.l3Tunnel = tunnel
				go func() { _, err := tunnel.getConn("demo"); ready <- err }()
			} else {
				go func() { ready <- labTCP(c) }()
			}
			select {
			case <-d.hang:
			case err := <-ready:
				t.Fatalf("unexpected early exit: %v", err)
			case <-time.After(3 * time.Second):
				t.Fatal("handshake did not reach the local gateway")
			}
			c.Close()
			select {
			case err := <-ready:
				if err == nil || len(d.calls) != 1 {
					t.Fatal("cancelled handshake returned a tunnel or replayed login")
				}
			case <-time.After(time.Second):
				t.Fatal("disconnect waited for the full handshake timeout")
			}
		})
	}
}
