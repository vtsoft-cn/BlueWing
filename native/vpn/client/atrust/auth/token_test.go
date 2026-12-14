package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/mythologyli/zju-connect/internal/bluewing"
)

func TestAuthStepFromTokenService(t *testing.T) {
	step := authStepFromData(authStepData{
		NextService: "auth/token",
		NextServiceList: []authServiceInfo{{
			AuthID:   "totp-id",
			AuthType: "auth/totp",
		}},
	})
	if step.Service != "auth/totp" || step.AuthID != "totp-id" {
		t.Fatalf("unexpected token step: %+v", step)
	}

	step = authStepFromData(authStepData{NextService: "auth/sendSms"})
	if step.Service != "auth/sms" || step.SMSMode != smsWithoutAuthID {
		t.Fatalf("unexpected sendSms step: %+v", step)
	}
	step = authStepFromData(authStepData{
		NextService: "auth/token",
		AuthServerList: []authServiceInfo{
			{AuthType: "auth/sms", AuthID: "sms-id"},
			{AuthType: "auth/totp", AuthID: "totp-id"},
		},
	})
	if step.Service != "auth/totp" || step.AuthID != "totp-id" ||
		step.SMSAlternative == nil || step.SMSAlternative.AuthID != "sms-id" {
		t.Fatalf("default token and SMS option were not preserved: %+v", step)
	}
}

func TestTOTPAllowsOnlyGatewayOfferedSMSInSameSession(t *testing.T) {
	for _, tc := range []struct {
		name, smsOption string
		switchToSMS     bool
	}{
		{name: "switch", smsOption: `,{"authType":"auth/sms","authId":"sms-id"}`, switchToSMS: true},
		{name: "keep TOTP", smsOption: `,{"authType":"auth/sms","authId":"sms-id"}`},
		{name: "TOTP only"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requests := make(chan string, 8)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				path, action := r.URL.Path, r.URL.Query().Get("action")
				requests <- r.Method + " " + path + " " + action
				if path == "/passport/v1/auth/authCheck" {
					http.SetCookie(w, &http.Cookie{Name: "test-session", Value: "pending", Path: "/"})
					fmt.Fprintf(w, `{"code":0,"data":{"nextService":"auth/token","nextServiceList":[{"authType":"auth/token","subType":"totp","authId":"totp-id"}%s]}}`, tc.smsOption)
					return
				}
				if cookie, err := r.Cookie("test-session"); err != nil || cookie.Value != "pending" {
					t.Error("changed authentication session")
				}
				switch path {
				case "/passport/v1/public/phoneNumber", "/passport/v1/auth/sms":
					if action != "checkcode" && r.URL.Query().Get("authId") != "sms-id" {
						t.Error("did not use the gateway's SMS authId")
					}
				case "/passport/v1/auth/token":
					var payload map[string]any
					if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload["totpToken"] != "123456" {
						t.Error("did not submit the TOTP code")
					}
				default:
					t.Errorf("unexpected request %s", path)
				}
				if action == "checkcode" {
					var payload map[string]any
					if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload["authId"] != "sms-id" || payload["code"] != "654321" || payload["skipSecondaryAuth"] != "0" {
						t.Error("invalid SMS verification request")
					}
				}
				fmt.Fprint(w, `{"code":0,"data":{}}`)
			}))
			defer server.Close()

			var prompts []string
			bluewing.Configure(context.Background(), bluewing.Policy{}, func(kind, _ string, _ []byte) (string, error) {
				prompts = append(prompts, kind)
				switch kind {
				case bluewing.OTPOrSMS:
					if tc.switchToSMS {
						return bluewing.SwitchToSMS, nil
					}
					return "123456", nil
				case "otp":
					return "123456", nil
				case "confirm-sms":
					if len(requests) != 1 {
						t.Error("made SMS requests before confirmation")
					}
					return "confirm", nil
				case "sms":
					return "654321", nil
				}
				return "", fmt.Errorf("unexpected prompt %s", kind)
			})
			t.Cleanup(func() { bluewing.Configure(context.Background(), bluewing.Policy{}, nil) })
			session := newTLSTestSession(server)
			session.client = server.Client()
			session.client.Jar, _ = cookiejar.New(nil)
			if err := session.continueAuth(authStep{Service: "auth/authCheck"}); err != nil {
				t.Fatal(err)
			}
			expectedPrompts := []string{"otp"}
			expectedRequests := []string{"GET /passport/v1/auth/authCheck ", "POST /passport/v1/auth/token "}
			if tc.smsOption != "" {
				expectedPrompts[0] = bluewing.OTPOrSMS
			}
			if tc.switchToSMS {
				expectedPrompts = append(expectedPrompts, "confirm-sms", "sms")
				expectedRequests = []string{
					"GET /passport/v1/auth/authCheck ",
					"GET /passport/v1/public/phoneNumber ",
					"GET /passport/v1/auth/sms sendsms",
					"POST /passport/v1/auth/sms checkcode",
				}
			}
			var actualRequests []string
			for len(requests) != 0 {
				actualRequests = append(actualRequests, <-requests)
			}
			if !reflect.DeepEqual(prompts, expectedPrompts) || !reflect.DeepEqual(actualRequests, expectedRequests) {
				t.Fatalf("prompts = %v, requests = %v", prompts, actualRequests)
			}
		})
	}
}

func TestParseTokenInput(t *testing.T) {
	token, skip := parseTokenInput(" $ 123456 ")
	if token != "123456" || skip != 1 {
		t.Fatalf("unexpected parsed token: token=%q skip=%d", token, skip)
	}
}

func TestSubmitTOTPToken(t *testing.T) {
	type requestPayload struct {
		Username          string `json:"username"`
		Action            string `json:"action"`
		TOTPToken         string `json:"totpToken"`
		IsPrevEffect      bool   `json:"isPrevEffect"`
		SkipSecondaryAuth int    `json:"skipSecondaryAuth"`
	}

	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/passport/v1/auth/token" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		var payload requestPayload
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if payload.Username != "user@domain" || payload.Action != "auth" || payload.TOTPToken != "123456" || payload.IsPrevEffect || payload.SkipSecondaryAuth != 0 {
			t.Errorf("unexpected payload: %+v", payload)
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"code":0,"data":{"nextService":"auth/accessCheck"}}`)
	}))
	defer server.Close()

	session := newTLSTestSession(server)
	session.username = "user@domain"
	step, err := session.submitToken(map[string]interface{}{
		"username":          session.username,
		"action":            "auth",
		"totpToken":         "123456",
		"isPrevEffect":      false,
		"skipSecondaryAuth": 0,
	})
	if err != nil {
		t.Fatal(err)
	}
	if step.Service != "auth/accessCheck" {
		t.Fatalf("unexpected next step: %+v", step)
	}
}

func TestSubmitTokenAllowsSessionBoundIdentity(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if _, found := payload["username"]; found {
			t.Errorf("session-bound token request unexpectedly included username: %+v", payload)
		}
		fmt.Fprint(w, `{"code":0,"data":{}}`)
	}))
	defer server.Close()

	session := newTLSTestSession(server)
	payload := map[string]interface{}{"totpToken": "123456"}
	session.addUsername(payload)
	if _, err := session.submitToken(payload); err != nil {
		t.Fatal(err)
	}
}

func TestSMSUsernameIsAvailableToTokenStep(t *testing.T) {
	session := &Session{}
	method := SMSLogin{Phone: "13800138000", Domain: "example"}
	session.username = smsUsername(method.Phone, method.Domain)

	payload := make(map[string]interface{})
	session.addUsername(payload)
	if got := payload["username"]; got != "13800138000@example" {
		t.Fatalf("SMS token username = %v, want 13800138000@example", got)
	}
}

func TestAccessCheck(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/passport/v1/auth/accessCheck" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		fmt.Fprint(w, `{"code":0,"data":{}}`)
	}))
	defer server.Close()

	session := newTLSTestSession(server)
	step, err := session.accessCheck()
	if err != nil {
		t.Fatal(err)
	}
	if step.Service != "" {
		t.Fatalf("unexpected next step: %+v", step)
	}
}
