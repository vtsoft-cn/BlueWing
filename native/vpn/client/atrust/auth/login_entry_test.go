package auth

import (
	"errors"
	"strings"
	"testing"
)

func TestSelectLoginBeforeCredentials(t *testing.T) {
	psw := AuthInfo{LoginDomain: "branch", AuthType: "auth/psw", AuthName: "Branch"}
	sms := AuthInfo{LoginDomain: "mobile", AuthType: "auth/smsCheckCode", AuthName: "Phone"}
	hq := AuthInfo{LoginDomain: "hq", AuthType: "auth/psw", AuthName: "HQ"}
	def := AuthInfo{LoginDomain: "", AuthType: "auth/psw", AuthName: "Default"}
	never := func([]AuthInfo) (int, error) {
		t.Fatal("not ambiguous")
		return -1, nil
	}
	for _, tc := range []struct {
		method  LoginMethod
		entries []AuthInfo
		want    AuthInfo
	}{
		{PasswordLogin{}, []AuthInfo{sms, psw}, psw},
		{SMSLogin{}, []AuthInfo{sms, psw}, sms},
		{PasswordLogin{Domain: "hq"}, []AuthInfo{sms, psw, hq}, hq},
		{PasswordLogin{}, []AuthInfo{psw, def, hq}, def},
	} {
		got, err := selectLogin(tc.method, tc.entries, never)
		if err != nil || got != tc.want {
			t.Fatalf("selected %+v instead of %+v: %v", got, tc.want, err)
		}
	}
	for _, method := range []LoginMethod{PasswordLogin{Domain: "does-not-exist"}, SMSLogin{}} {
		if _, err := selectLogin(method, []AuthInfo{psw}, never); err == nil || !strings.Contains(err.Error(), "combination not found") {
			t.Fatalf("unexpected fallback: %v", err)
		}
	}
	for _, tc := range []struct {
		index int
		want  bool
	}{{0, true}, {1, true}, {2, false}, {-1, false}} {
		choices := 0
		got, err := selectLogin(PasswordLogin{}, []AuthInfo{sms, psw, hq}, func(candidates []AuthInfo) (int, error) {
			choices++
			if len(candidates) != 2 || candidates[0] != psw || candidates[1] != hq {
				t.Fatalf("bad entries %+v", candidates)
			}
			return tc.index, nil
		})
		if choices != 1 || tc.want != (err == nil) || tc.want && got != []AuthInfo{psw, hq}[tc.index] {
			t.Fatalf("ambiguous choice %d: %+v %v", tc.index, got, err)
		}
	}
	if _, err := selectLogin(PasswordLogin{}, []AuthInfo{psw, hq}, nil); err == nil {
		t.Fatal("must not guess between login domains")
	}
	cancelled := errors.New("user cancelled selection")
	if _, err := selectLogin(PasswordLogin{}, []AuthInfo{psw, hq}, func([]AuthInfo) (int, error) { return 0, cancelled }); err != cancelled {
		t.Fatalf("want original error, got %v", err)
	}
}
