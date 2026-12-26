package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/cookiejar"
	"net/url"
)

const maxSessionReply = 2 << 20

var (
	ErrSessionExpired = errors.New("aTrust session expired")
	errCheckFailed    = errors.New("could not verify aTrust session")
)

// IsSessionRejection recognizes explicit invalid-SID/expired-session codes.
// A tunnel response is a hint. Only the login gateway can end the session.
func IsSessionRejection(code int64) bool { return code == 10000004 || code == 75500002 }

func checkLoginStatus(code, login *int) error {
	if code == nil {
		return errCheckFailed
	}
	if IsSessionRejection(int64(*code)) {
		return ErrSessionExpired
	}
	if *code == 0 {
		if login != nil {
			switch *login {
			case 0:
				return ErrSessionExpired
			case 1:
				return nil
			}
		}
	}
	return errCheckFailed
}

// Hold response cookies until the gateway confirms that the session is
// still valid. A transient error, even with Set-Cookie, must not log us out.
type cookieUpdate struct {
	target  *url.URL
	cookies []*http.Cookie
}
type pendingJar struct {
	source  http.CookieJar
	updates []cookieUpdate
}

func (j *pendingJar) SetCookies(target *url.URL, cookies []*http.Cookie) {
	j.updates = append(j.updates, cookieUpdate{target, cookies})
}

func (j *pendingJar) Cookies(target *url.URL) []*http.Cookie {
	original := j.source.Cookies(target)
	if len(j.updates) == 0 {
		return original
	}
	view, _ := cookiejar.New(nil)
	for _, cookie := range original {
		cookie.Path = "/"
	}
	view.SetCookies(target, original)
	for _, change := range j.updates {
		view.SetCookies(change.target, change.cookies)
	}
	return view.Cookies(target)
}

func (s *Session) Snapshot() (LoginResult, error) {
	sid, cookies := sessionCookies(s)
	if sid == "" {
		return LoginResult{}, ErrSessionExpired
	}
	return LoginResult{SID: sid, Cookies: cookies}, nil
}

// SessionChecker hands off only the established session. Discard the
// login ticket, TOTP secret, challenge replies and diagnostic transport.
func (s *Session) SessionChecker() func(context.Context) (LoginResult, error) {
	control := &Session{
		client:               &http.Client{Jar: s.client.Jar, Timeout: s.client.Timeout},
		maintenanceTransport: s.maintenanceTransport,
		deviceID:             s.deviceID, baseHost: s.baseHost, baseURL: s.baseURL,
		rid: s.rid, csrfToken: s.csrfToken,
	}
	return control.refresh
}

// The worker never asks for a ticket, follows a login redirect, or submits credentials.
func (s *Session) refresh(ctx context.Context) (LoginResult, error) {
	jar := &pendingJar{source: s.client.Jar}
	probe := *s
	probe.client = &http.Client{
		Transport:     s.maintenanceTransport, // Same TLS policy, no capture of maintenance traffic.
		Timeout:       s.client.Timeout,
		Jar:           jar,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	if _, _, err := probe.fetchAuthConfig(ctx, false, false, true); err != nil {
		return LoginResult{}, err
	}
	result, err := probe.Snapshot()
	if err != nil {
		return LoginResult{}, err
	}
	if err = ctx.Err(); err != nil {
		return LoginResult{}, err
	}
	for _, change := range jar.updates {
		jar.source.SetCookies(change.target, change.cookies)
	}
	s.csrfToken = probe.csrfToken
	return result, nil
}
