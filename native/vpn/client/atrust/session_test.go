package atrust

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/mythologyli/zju-connect/client/atrust/auth"
)

func TestSessionMaintenanceRecoveryRotationAndExpiry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		saved := make(chan []byte, 8)
		var expired, checks atomic.Int32
		other := NewClient(ClientOptions{Session: SessionOptions{SID: "neighbor"}})
		defer other.Close()
		c := NewClient(ClientOptions{Session: SessionOptions{SID: "original"},
			OnSessionUpdated: func(b []byte) { saved <- b },
			OnSessionExpired: func(error) { expired.Add(1) },
		})
		defer c.Close()
		liveTunnel := clientInfo{sessionID: c.sessionID}
		data := auth.ClientAuthData{DeviceID: "sample", ServerVersionInfo: json.RawMessage(`{"code":0}`)}
		go c.maintainSession(func(ctx context.Context) (auth.LoginResult, error) {
			n := checks.Add(1)
			if _, ok := ctx.Deadline(); !ok {
				t.Error("unbounded control request")
			}
			switch n {
			case 1, 2:
				return auth.LoginResult{}, errors.New("temporary")
			case 3, 4:
				return auth.LoginResult{SID: "new", Cookies: []auth.Cookie{{Name: "sid", Value: "new"}}}, nil
			default:
				return auth.LoginResult{}, auth.ErrSessionExpired
			}
		}, data, DefaultSessionInterval)
		advance := func(d time.Duration) { synctest.Wait(); time.Sleep(d); synctest.Wait() }
		advance(DefaultSessionInterval)
		if !c.Health().SessionRetrying || checks.Load() != 1 || c.sessionID() != "original" || len(saved) != 0 || expired.Load() != 0 {
			t.Fatal("transient error lost a working session")
		}
		advance(2 * time.Minute)
		if checks.Load() != 2 {
			t.Fatal("failed refresh did not back off")
		}
		advance(time.Minute)
		if checks.Load() != 3 || c.Health().SessionRetrying || c.sessionID() != "new" || len(saved) != 1 {
			t.Fatal("did not adopt the new credentials")
		}
		var got auth.ClientAuthData
		if json.Unmarshal(<-saved, &got) != nil || got.DeviceID != data.DeviceID || len(got.Cookies) != 1 || got.Cookies[0].Value != "new" || string(got.ServerVersionInfo) != string(data.ServerVersionInfo) {
			t.Fatal("refresh lost client data")
		}
		// A tunnel created before rotation must use the new SID on the next flow.
		body, err := buildAuthRequest(liveTunnel, []byte("test"), packetMeta{atype: 4, proto: 17, dstIP: net.IPv4(192, 0, 2, 2)}, &conntrack{appID: "sample"})
		var request authRequestIP
		if err != nil || json.Unmarshal(body, &request) != nil || request.Sid != "new" {
			t.Fatal("existing L3 tunnel used stale credentials")
		}
		advance(DefaultSessionInterval)
		if checks.Load() != 4 || len(saved) != 0 {
			t.Fatal("saved unchanged credentials or did not restore normal cadence")
		}
		advance(DefaultSessionInterval * 3)
		if checks.Load() != 5 || expired.Load() != 1 || c.lifecycleCtx.Err() == nil || c.sessionID() != "" || c.RequestProbe() {
			t.Fatal("expired client remained active")
		}
		if other.lifecycleCtx.Err() != nil || other.sessionID() != "neighbor" {
			t.Fatal("session expiry affected a different client")
		}
	})
}

func TestTunnelSessionHintsAreVerifiedAndRateLimited(t *testing.T) {
	if !errors.Is(parseTCPTunnelAuthResponse(`{"code":75500002}`), auth.ErrSessionExpired) {
		t.Fatal("no refresh hint for expired SID")
	}
	synctest.Test(t, func(t *testing.T) {
		var checks, expired atomic.Int32
		c := NewClient(ClientOptions{Session: SessionOptions{SID: "valid"}, OnSessionExpired: func(error) { expired.Add(1) }})
		defer c.Close()
		go c.maintainSession(func(ctx context.Context) (auth.LoginResult, error) {
			n := checks.Add(1)
			if n == 1 {
				return auth.LoginResult{SID: "valid"}, nil
			}
			return auth.LoginResult{}, auth.ErrSessionExpired
		}, auth.ClientAuthData{}, DefaultSessionInterval)
		synctest.Wait()
		for range 100 {
			c.requestSessionCheck()
		}
		synctest.Wait()
		if checks.Load() != 1 || expired.Load() != 0 || c.sessionID() != "valid" {
			t.Fatal("a burst of tunnel denials caused a needless logout or redundant checks")
		}
		time.Sleep(time.Minute)
		c.requestSessionCheck()
		synctest.Wait()
		if checks.Load() != 2 || expired.Load() != 1 {
			t.Fatal("gateway did not confirm expiry")
		}
	})
}

func TestCloseDuringRefreshDiscardsLateCredentials(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := NewClient(ClientOptions{Session: SessionOptions{SID: "before"},
			OnSessionUpdated: func([]byte) { t.Error("saved after disconnect") },
			OnSessionExpired: func(error) { t.Error("expiry emitted after disconnect") },
		})
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.maintainSession(func(ctx context.Context) (auth.LoginResult, error) {
				<-ctx.Done()
				return auth.LoginResult{SID: "too late", Cookies: []auth.Cookie{{Name: "sid", Value: "late"}}}, nil
			}, auth.ClientAuthData{}, time.Minute)
		}()
		synctest.Wait()
		time.Sleep(time.Minute)
		synctest.Wait()
		c.Close()
		synctest.Wait()
		select {
		case <-done:
		default:
			t.Fatal("the refresh worker survived disconnect")
		}
		if c.sessionID() != "" {
			t.Fatal("late credentials restored a closed client")
		}
	})
}
