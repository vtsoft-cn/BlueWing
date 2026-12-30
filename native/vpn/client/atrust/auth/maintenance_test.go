package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func maintenanceSession(t *testing.T, handler http.HandlerFunc) *Session {
	t.Helper()
	server := httptest.NewTLSServer(handler)
	t.Cleanup(server.Close)
	s := NewSession(strings.TrimPrefix(server.URL, "https://"), nil)
	s.client.Jar.SetCookies(&url.URL{Scheme: "https", Host: s.baseHost}, []*http.Cookie{{Name: "sid", Value: "initial", Path: "/"}})
	s.csrfToken = "original"
	return s
}

func TestRefreshOnlyUsesCurrentSessionAndCommitsSuccessfulRotation(t *testing.T) {
	s := maintenanceSession(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/passport/v1/public/authConfig" || r.URL.Query().Has("needTicket") || r.URL.Query().Has("mod") {
			t.Errorf("unexpected maintenance request: %s %s", r.Method, r.URL.Path)
		}
		cookie, err := r.Cookie("sid")
		if err != nil {
			t.Error(err)
			return
		}
		token := r.Header.Get("x-csrf-token")
		if cookie.Value == "initial" && token == "original" {
			http.SetCookie(w, &http.Cookie{Name: "sid", Value: "rotated", Path: "/"})
			fmt.Fprint(w, `{"code":0,"data":{"isLogin":1,"security":{"csrfToken":"next"}}}`)
		} else {
			if cookie.Value != "rotated" || token != "next" {
				t.Error("did not present refreshed session")
			}
			fmt.Fprint(w, `{"code":0,"data":{"isLogin":1}}`)
		}
	})
	check := s.SessionChecker()
	for range 2 {
		result, err := check(t.Context())
		if err != nil || result.SID != "rotated" || len(result.Cookies) != 1 || result.Cookies[0].Value != "rotated" || s.csrfToken != "original" {
			t.Fatalf("session did not rotate correctly: %v", err)
		}
	}
}

func TestExpiredSessionPreservesTheGatewayMessage(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusUnauthorized} {
		s := maintenanceSession(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			fmt.Fprint(w, `{"code":75500002,"message":"会话已过期\n  ref=7"}`)
		})
		_, err := s.refresh(t.Context())
		if !errors.Is(err, ErrSessionExpired) || err.Error() != "会话已过期\n  ref=7" {
			t.Fatalf("HTTP %d: lost original session error: %v", status, err)
		}
	}
}

func TestRefreshSeparatesConfirmedExpiryFromTransientFailures(t *testing.T) {
	for _, tc := range []struct {
		name    string
		status  int
		body    string
		expired bool
	}{
		{"timeout", 504, `{"code":0,"data":{"isLogin":0}}`, false},
		{"redirect", 302, "", false},
		{"malformed", 200, `{"data":`, false},
		{"missing login", 200, `{"code":0,"data":{}}`, false},
		{"missing code", 200, `{"data":{"isLogin":0}}`, false},
		{"unknown state", 200, `{"code":0,"data":{"isLogin":2}}`, false},
		{"business error", 200, `{"code":99,"data":{"isLogin":0}}`, false},
		{"forbidden by proxy", 403, "blocked", false},
		{"unauthorized", 401, "", true},
		{"logged out", 200, `{"code":0,"data":{"isLogin":0}}`, true},
		{"invalid", 200, `{"code":10000004}`, true},
		{"expired", 200, `{"code":75500002}`, true},
		{"deleted cookie", 200, `{"code":0,"data":{"isLogin":1}}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := maintenanceSession(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/passport/v1/public/authConfig" {
					t.Error("followed a redirect or attempted a second login")
				}
				http.SetCookie(w, &http.Cookie{Name: "sid", Path: "/", MaxAge: -1})
				if tc.status == 302 {
					w.Header().Set("Location", "/login")
				}
				w.WriteHeader(tc.status)
				fmt.Fprint(w, tc.body)
			})
			result, err := s.refresh(t.Context())
			if err == nil || errors.Is(err, ErrSessionExpired) != tc.expired || result.SID != "" {
				t.Fatalf("unexpected outcome: %v", err)
			}
			if sid, _ := sessionCookies(s); sid != "initial" || s.csrfToken != "original" {
				t.Fatal("failed request mutated cookies or CSRF state")
			}
		})
	}
}

func TestRefreshCancelledWithCaller(t *testing.T) {
	started := make(chan struct{})
	s := maintenanceSession(t, func(w http.ResponseWriter, r *http.Request) { close(started); <-r.Context().Done() })
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := s.refresh(ctx); done <- err }()
	<-started
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("refresh survived cancellation")
	}
}
