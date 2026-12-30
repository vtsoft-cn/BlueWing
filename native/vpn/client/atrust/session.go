package atrust

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/client/atrust/auth"
)

// DefaultSessionInterval is used only for an authenticated control session.
const DefaultSessionInterval = 30 * time.Minute

func (c *Client) sessionID() string {
	c.sessionMu.RLock()
	defer c.sessionMu.RUnlock()
	return c.sid
}

func (c *Client) setSessionID(value string) bool {
	c.sessionMu.Lock()
	defer c.sessionMu.Unlock()
	if c.lifecycleCtx.Err() != nil {
		return false
	}
	c.sid = value
	return true
}

func (c *Client) setSessionRetrying(retrying bool) {
	c.monitor.mu.Lock()
	changed := c.monitor.health.SessionRetrying != retrying
	c.monitor.health.SessionRetrying = retrying
	c.monitor.mu.Unlock()
	if changed {
		c.publishHealth()
	}
}

func (c *Client) requestSessionCheck() {
	if c.lifecycleCtx.Err() != nil {
		return
	}
	select {
	case c.sessionCheckNow <- struct{}{}:
	default:
	}
}

type sessionCheck func(context.Context) (auth.LoginResult, error)

func expiredSession(stage string, code int64, message string) error {
	failure := client.NewGatewayError(stage, code, message)
	failure.Cause = auth.ErrSessionExpired
	return failure
}

// A single worker owns the HTTP cookie jar after setup. No login method,
// password or OTP is captured here, even when reauthentication is needed.
func (c *Client) maintainSession(check sessionCheck, data auth.ClientAuthData, interval time.Duration) {
	timer := time.NewTimer(interval)
	defer timer.Stop()
	failures := 0
	var lastAttempt time.Time
	for {
		select {
		case <-c.lifecycleCtx.Done():
			return
		case <-timer.C:
		case <-c.sessionCheckNow:
			if failures > 0 || time.Since(lastAttempt) < min(interval, time.Minute) {
				continue
			}
		}
		if c.lifecycleCtx.Err() != nil {
			return
		}
		lastAttempt = time.Now()
		ctx, cancel := context.WithTimeout(c.lifecycleCtx, 20*time.Second)
		result, err := check(ctx)
		cancel()
		if c.lifecycleCtx.Err() != nil {
			return
		}
		switch {
		case errors.Is(err, auth.ErrSessionExpired):
			// Invalidate this profile before its tunnel closes, so a normal
			// transport failure cannot race the reauthentication prompt.
			c.lifecycleCancel()
			if c.onSessionExpired != nil {
				c.onSessionExpired(err)
			}
			c.Close()
			return
		case err != nil || result.SID == "":
			c.setSessionRetrying(true)
			timer.Reset(min(interval, time.Minute<<min(failures, 3)))
			failures++
		default:
			if !c.setSessionID(result.SID) {
				return
			}
			failures = 0
			c.setSessionRetrying(false)
			if !slices.Equal(data.Cookies, result.Cookies) {
				data.Cookies = result.Cookies
				if c.onSessionUpdated != nil {
					if encoded, err := json.Marshal(data); err == nil && c.lifecycleCtx.Err() == nil {
						c.onSessionUpdated(encoded)
					}
				}
			}
			timer.Reset(interval)
		}
	}
}
