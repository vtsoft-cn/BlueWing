package bluewing

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDiagnosticModesNeverDiscloseBodiesHeadersOrURLCredentials(t *testing.T) {
	const payload = `{"otp":"123456","password":"example-secret"}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if string(b) != payload {
			t.Error("request body changed")
		}
		w.Header().Set("Set-Cookie", "sid=original-cookie")
		_, _ = io.WriteString(w, `{"code":75500503,"message":"original-message"}`)
	}))
	defer server.Close()
	for _, full := range []bool{false, true} {
		var entries []map[string]any
		Configure(context.Background(), Policy{}, func(string, string, []byte) (string, error) { return "", nil })
		SetDiagnostics(func(d map[string]any) { entries = append(entries, d) }, full)
		tr := Transport(http.DefaultTransport)
		req, _ := http.NewRequest("POST", server.URL+"/auth?sid=original", strings.NewReader(payload))
		resp, err := tr.RoundTrip(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if !strings.Contains(string(body), "75500503") || len(entries) != 1 {
			t.Fatal("response or trace altered", entries)
		}
		d := entries[0]
		if d["requestBody"] != nil || d["responseBody"] != nil || d["responseHeaders"] != nil || strings.Contains(d["url"].(string), "sid=") {
			t.Fatal("basic mode logged credential content", d)
		}
	}
	SetDiagnostics(nil, false)
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestResourceHTTPTraceDoesNotBufferPayload(t *testing.T) {
	Configure(context.Background(), Policy{}, func(string, string, []byte) (string, error) { return "", nil })
	defer Configure(context.Background(), Policy{}, nil)
	var events []map[string]any
	SetDiagnostics(func(entry map[string]any) { events = append(events, entry) }, true)
	defer SetDiagnostics(nil, false)
	tr := Transport(roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("private response"))}, nil
	}))
	req, _ := http.NewRequest("GET", "https://gateway.invalid/por/rclist.csp?sid=private", nil)
	req.Header.Set("Cookie", "TWFID=private")
	resp, err := tr.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	saved, _ := resp.Body.(*capturedBody).snapshot()
	if err != nil || string(data) != "private response" || saved != "" || len(events) != 1 {
		t.Fatal("resource response was altered or retained")
	}
	entry := events[0]
	if entry["stage"] != "/por/rclist.csp" || entry["status"] != 200 || entry["durationMs"] == nil ||
		entry["responseBody"] != nil || entry["requestHeaders"] != nil || strings.Contains(entry["url"].(string), "private") {
		t.Fatal("expected only safe HTTP metadata")
	}
}

func TestTransportRetainsCallerDeadlineAndValues(t *testing.T) {
	type key struct{}
	ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), key{}, "value"), 20*time.Millisecond)
	defer cancel()
	Configure(context.Background(), Policy{}, func(string, string, []byte) (string, error) { return "", nil })
	SetDiagnostics(nil, false)
	tr := Transport(roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.Context().Value(key{}) != "value" {
			t.Error("caller context lost")
		}
		select {
		case <-r.Context().Done():
			return nil, r.Context().Err()
		case <-time.After(time.Second):
			t.Error("caller timeout ignored")
			return nil, context.DeadlineExceeded
		}
	}))
	req, _ := http.NewRequestWithContext(ctx, "GET", "http://example.invalid", nil)
	if _, err := tr.RoundTrip(req); err == nil {
		t.Fatal("deadline ignored")
	}
}
func TestCaptureIsBounded(t *testing.T) {
	b := &capturedBody{ReadCloser: io.NopCloser(strings.NewReader(strings.Repeat("x", diagnosticBodyLimit+100)))}
	all, err := io.ReadAll(b)
	text, truncated := b.snapshot()
	if err != nil || len(all) != diagnosticBodyLimit+100 || len(text) != diagnosticBodyLimit || !truncated {
		t.Fatal("capture changed stream or grew unbounded")
	}
}

func TestLocalHTTPExchangePreservesOriginalResponseAndHeaders(t *testing.T) {
	Configure(context.Background(), Policy{}, func(string, string, []byte) (string, error) { return "", nil })
	defer Configure(context.Background(), Policy{}, nil)
	var saved map[string]any
	SetDiagnostics(func(entry map[string]any) { saved = entry }, true)
	defer SetDiagnostics(nil, false)
	const body = "{\n  \"status\": 20004, \"message\": \"Invalid username or password!\", \"detail\": [1, 2]\n}"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-secret" {
			t.Error("request unexpectedly modified")
		}
		w.Header().Add("X-Reason", "first")
		w.Header().Add("X-Reason", "second")
		w.Header().Add("Set-Cookie", "session=never-log-me")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(403)
		_, _ = io.WriteString(w, body)
	}))
	defer server.Close()
	req, _ := http.NewRequest("POST", server.URL+"/auth?lang=zh&sid=private-session", strings.NewReader(`{"password":"private-password","domain":"demo","otp":"123456"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer test-secret")
	req.Header.Set("X-Request", "fixture")
	resp, err := Transport(http.DefaultTransport).RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if string(got) != body {
		t.Fatal("body changed")
	}
	info := saved["exchange"].(map[string]any)
	if info["responseBody"] != body || info["status"] != 403 || info["responseEOF"] != true ||
		info["requestHeaders"].(http.Header).Get("X-Request") != "fixture" ||
		len(info["responseHeaders"].(http.Header).Values("X-Reason")) != 2 ||
		!strings.Contains(info["url"].(string), "?lang=zh&sid=") || !strings.Contains(info["requestBody"].(string), `"domain":"demo"`) {
		t.Fatalf("missing HTTP evidence: %#v", info)
	}
	data, _ := json.Marshal(saved)
	for _, secret := range []string{"private-session", "private-password", "123456", "never-log-me", "test-secret"} {
		if strings.Contains(string(data), secret) {
			t.Error("sensitive value in native report")
		}
	}
}
func TestBodyFormatsAndMalformedPayloadStayReadable(t *testing.T) {
	for _, sample := range []struct{ raw, want string }{
		{`<?xml version="1.0"?><Auth><TwfID>secret-value</TwfID><ErrorCode>20004</ErrorCode><Note><![CDATA[Invalid username or password!]]></Note></Auth>`, `<Note><![CDATA[Invalid username or password!]]></Note>`},
		{`{"reason":"failed on L3","token":"secret-value"`, `"reason":"failed on L3"`},
		{`<!doctype html><html><body>403 <input type="hidden" value="secret-value"></body></html>`, `<body>403 `},
		{`{"success":false,"message":"wrong account","code":20004,"token":"secret-value"}`, `"code":20004`},
		{`<Auth><CSRF_RAND_CODE>secret-value</CSRF_RAND_CODE><Note>incomplete`, `<Note>incomplete`},
		{`No trusted endpoint can be added.`, `No trusted endpoint can be added.`},
		{`{"detail":[{"id":5,"checkCode":"secret-value"}],"message":"timeout"}`, `"message":"timeout"`},
	} {
		text, _ := bodyText(sample.raw, http.Header{}, false, false)
		if !strings.Contains(text, sample.want) || strings.Contains(text, "secret-value") {
			t.Errorf("bad copy: %s", text)
		}
	}
	value, _ := bodyText("user=fixture&password=secret-value&lang=zh", http.Header{}, true, false)
	if value != "user=fixture&password=[REDACTED]&lang=zh" {
		t.Fatal(value)
	}
}
