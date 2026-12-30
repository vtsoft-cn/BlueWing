package auth

import (
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"github.com/mythologyli/zju-connect/internal/bluewing"
	"io"
	mathrand "math/rand"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/log"
)

const (
	UserAgent    = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) aTrustTray/2.4.10.50 Chrome/83.0.4103.94 Electron/9.0.2 Safari/537.36 aTrustTray-Linux-Plat-Ubuntu-x64 SPCClientType"
	maxAttempts  = 5
	maxAuthSteps = 8
)

var sharedParams = url.Values{
	"clientType": {"SDPClient"},
	"platform":   {"Linux"},
	"lang":       {"en-US"},
}

func WithSharedParams(extra url.Values) url.Values {
	combined := make(url.Values, len(sharedParams)+len(extra))
	for k, v := range sharedParams {
		combined[k] = append([]string(nil), v...)
	}

	for k, v := range extra {
		for _, val := range v {
			// notice: not Add()
			combined.Set(k, val)
		}
	}

	return combined
}

type Cookie struct {
	Host   string `json:"host"`
	Scheme string `json:"scheme"`
	Name   string `json:"name"`
	Value  string `json:"value"`
}

type ClientAuthData struct {
	Cookies           []Cookie        `json:"cookies"`
	DeviceID          string          `json:"device_id"`
	ServerVersionInfo json.RawMessage `json:"server_version_info,omitempty"`
}

type ServerVersionInfo struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		Capacities struct {
			ZeroRTT struct {
				Version string `json:"version"`
			} `json:"zeroRTT"`
		} `json:"capacities"`
		Options struct {
			Tun0RTT struct {
				Enable bool `json:"enable"`
			} `json:"tun0rtt"`
		} `json:"options"`
	} `json:"data"`
}

func ParseServerVersionInfo(data []byte) (ServerVersionInfo, error) {
	var info ServerVersionInfo
	if err := json.Unmarshal(data, &info); err != nil {
		return info, fmt.Errorf("failed to parse aTrust server manifest: %w", err)
	}
	if info.Code != 0 {
		return info, client.NewGatewayError("manifest", info.Code, info.Message)
	}
	return info, nil
}

func (i ServerVersionInfo) TCPTunnelZeroRTT() bool {
	return i.Data.Capacities.ZeroRTT.Version != "" && i.Data.Options.Tun0RTT.Enable
}

type Session struct {
	client               *http.Client
	maintenanceTransport http.RoundTripper
	deviceID             string
	username             string
	totpSecret           string

	baseHost string
	baseURL  string

	rid            string
	env            string
	csrfToken      string
	pubKey         string
	pubKeyExp      string
	antiReplayRand string
	ticket         string

	response map[string]json.RawMessage
}

func NewSession(server string, tlsKeyLogWriter io.Writer, dialContext ...client.DialContextFunc) *Session {
	tr := &http.Transport{
		TLSClientConfig: &tls.Config{
			InsecureSkipVerify: true,
			KeyLogWriter:       tlsKeyLogWriter,
		},
	}
	if len(dialContext) > 0 && dialContext[0] != nil {
		tr.DialContext = dialContext[0]
	}
	if bluewing.Enabled() {
		tr.TLSClientConfig = bluewing.TLS(server)
	}
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Transport: bluewing.Transport(tr), Jar: jar, Timeout: 20 * time.Second}

	return &Session{
		client:               client,
		maintenanceTransport: tr,
		baseHost:             server,
		baseURL:              "https://" + server,
		rid:                  base64.StdEncoding.EncodeToString([]byte(server)),
		response:             make(map[string]json.RawMessage),
	}
}

type AuthInfo struct {
	LoginDomain string `json:"loginDomain"`
	AuthType    string `json:"authType"`
	AuthName    string `json:"authName"`
	LoginURL    string `json:"loginUrl"`
}

type LoginOptions struct {
	ChooseLogin func([]AuthInfo) (int, error)
	DeviceID    string
	Cookies     []Cookie
	TOTPSecret  string
}

type LoginResult struct {
	Username string
	SID      string
	Cookies  []Cookie
}

type LoginMethod interface {
	AuthType() string
	LoginDomain() string
	login(*Session, AuthInfo) error
}

func (s *Session) randSdpId(n ...int) string {
	length := 8
	if len(n) > 0 {
		length = n[0]
	}
	hexes := make([]byte, length)
	for i := 0; i < length; i++ {
		hexes[i] = "0123456789abcdef"[mathrand.Intn(16)]
	}
	return string(hexes)
}

func (s *Session) withGraphCheckCode(process func(string) (int, error), graphCodeFile string) error {
	graphCheckCodeEnable, err := process("")
	if err != nil {
		return err
	}

	for attempt := 1; graphCheckCodeEnable == 1 && attempt <= maxAttempts; attempt++ {
		if attempt > 1 {
			log.Printf("Captcha attempt %d/%d", attempt, maxAttempts)
		}

		imgData, err := s.checkCode()
		if err != nil {
			return err
		}

		_, _, err = s.authConfig(false, true)
		if err != nil {
			return err
		}

		var graphCheckCode string
		if bluewing.Enabled() {
			graphCheckCode, err = bluewing.Request("structured", "请按顺序点击验证码中的文字", imgData)
			if err != nil {
				return err
			}
		} else if graphCodeFile != "" {
			if writeErr := os.WriteFile(graphCodeFile, imgData, 0644); writeErr != nil {
				log.Printf("Warning: failed to write graph code image to %s: %v", graphCodeFile, writeErr)
			} else {
				log.Printf("Graph check code saved to %s", graphCodeFile)
			}

			log.Print("Please enter the graph check code JSON: ")
			_, err = fmt.Scanln(&graphCheckCode)
			if err != nil {
				return err
			}
		} else {
			graphCheckCode, err = serveCaptchaInBrowser(imgData, 5*time.Minute)
			if err != nil {
				return fmt.Errorf("failed to get captcha input: %w", err)
			}
		}

		log.DebugPrintf("graphCheckCode submitted: %s", graphCheckCode)

		graphCheckCodeEnable, err = process(graphCheckCode)
		if err != nil {
			return err
		}

		if graphCheckCodeEnable == 0 {
			return nil
		}

		log.Printf("Captcha verification failed (attempt %d/%d), retrying with new captcha...", attempt, maxAttempts)
	}

	if graphCheckCodeEnable != 0 {
		return fmt.Errorf("captcha verification failed after %d attempts", maxAttempts)
	}
	return nil
}

func (s *Session) GetAuthInfoList() ([]AuthInfo, error) {
	_, list, err := s.authConfig(false, true)
	return list, err
}

func (s *Session) continueAuth(step authStep) error {
	for attempt := 0; attempt < maxAuthSteps; attempt++ {
		log.DebugPrintf("Continue authentication: service=%s smsMode=%d", step.Service, step.SMSMode)

		var err error
		switch step.Service {
		case "":
			return nil
		case "auth/authCheck":
			step, err = s.authCheck()
		case "auth/sms":
			step, err = s.completeSMS(step, true)
		case "auth/customSms":
			step, err = s.completeCustomSMS()
		case "auth/totp":
			step, err = s.completeTOTP(step)
		case "auth/radius":
			step, err = s.completeRadius("auth/token")
		case "auth/challenge":
			step, err = s.completeRadius("auth/challenge")
		case "auth/accessCheck":
			step, err = s.accessCheck()
		case "auth/preEnhancedAuth", "auth/enhancedConfirm", "auth/enhancedDone":
			step, err = s.completeEnhancedAuth(step)
		case "auth/bindAuthDevice":
			step, err = s.bindAuthDevice(step)
		case "auth/token":
			return fmt.Errorf("token authentication type is missing")
		default:
			return fmt.Errorf("unsupported next authentication service: %s", step.Service)
		}
		if err != nil {
			return err
		}
	}

	return fmt.Errorf("authentication chain exceeded %d steps", maxAuthSteps)
}

func (s *Session) completeSMS(step authStep, refreshConfig bool) (authStep, error) {
	if step.SMSMode != smsWithAuthID && step.SMSMode != smsWithoutAuthID {
		return authStep{}, fmt.Errorf("unknown SMS authentication mode")
	}
	if err := bluewing.ConfirmSMS(); err != nil {
		return authStep{}, err
	}
	if refreshConfig && step.SMSMode == smsWithAuthID {
		// Gateways with a standalone SMS step can require a fresh ticket before sending.
		if _, _, err := s.authConfig(true, true); err != nil {
			return authStep{}, err
		}
	}

	phoneNumbers, err := s.phoneNumber(step.AuthID)
	if err != nil {
		log.Printf("Warning: failed to get phone number: %v", err)
	} else if len(phoneNumbers) > 0 {
		log.Printf("Phone number: %s", strings.Join(phoneNumbers, ", "))
	}

	if err := s.authSms(step); err != nil {
		return authStep{}, err
	}

	if refreshConfig && step.SMSMode == smsWithoutAuthID {
		// Older standalone SMS flows refresh the ticket after sending.
		if _, _, err := s.authConfig(true, true); err != nil {
			return authStep{}, err
		}
	}

	return s.smsCheckCode(step)
}

// Resolve the login entry before any credentials are submitted. Never try
// another realm after a rejection or substitute a configured realm.
func selectLogin(method LoginMethod, entries []AuthInfo, choose func([]AuthInfo) (int, error)) (AuthInfo, error) {
	kind, domain := method.AuthType(), method.LoginDomain()
	var matches []AuthInfo
	for _, entry := range entries {
		if entry.AuthType != kind {
			continue
		}
		if entry.LoginDomain == domain {
			return entry, nil
		}
		if domain == "" && (kind == "auth/psw" || kind == "auth/smsCheckCode") {
			matches = append(matches, entry)
		}
	}
	if len(matches) == 1 {
		return matches[0], nil
	}
	if len(matches) > 1 && choose != nil {
		index, err := choose(matches)
		if err != nil {
			return AuthInfo{}, err
		}
		if index < 0 || index >= len(matches) {
			return AuthInfo{}, fmt.Errorf("invalid login entry index: %d", index)
		}
		return matches[index], nil
	}
	return AuthInfo{}, fmt.Errorf("auth type/login domain combination not found: auth type: %s, login domain: %s", kind, domain)
}

func (s *Session) Login(method LoginMethod, opts LoginOptions) (LoginResult, error) {
	if len(opts.Cookies) > 0 {
		for _, cookie := range opts.Cookies {
			c := &http.Cookie{
				Name:  cookie.Name,
				Value: cookie.Value,
			}
			s.client.Jar.SetCookies(&url.URL{Host: cookie.Host, Scheme: cookie.Scheme}, []*http.Cookie{c})
		}
	}

	s.deviceID = opts.DeviceID
	s.totpSecret = opts.TOTPSecret
	defer func() { s.totpSecret = ""; s.ticket = "" }()
	s.env = base64.StdEncoding.EncodeToString([]byte(`{"deviceId":"` + opts.DeviceID + `"}`))

	isLogin, authInfoList, err := s.authConfig(false, true)
	if err != nil {
		return LoginResult{}, err
	}
	if isLogin == 1 {
		log.Println("Already logged in")
		username, err := s.onlineInfo()
		if err != nil {
			return LoginResult{}, err
		}
		sid, cookies := sessionCookies(s)
		return LoginResult{
			Username: username,
			SID:      sid,
			Cookies:  cookies,
		}, nil
	}

	if method == nil {
		return LoginResult{}, fmt.Errorf("login method is nil, but user is not logged in")
	}
	selected, err := selectLogin(method, authInfoList, opts.ChooseLogin)
	if err != nil {
		return LoginResult{}, err
	}
	log.Printf("Starting login with auth type: %s, login domain: %s", selected.AuthType, selected.LoginDomain)
	err = method.login(s, selected)
	if err != nil {
		return LoginResult{}, err
	}

	err = s.reportEnv()
	if err != nil {
		return LoginResult{}, err
	}

	err = s.continueAuth(authStep{Service: "auth/authCheck"})
	if err != nil {
		return LoginResult{}, err
	}

	username, err := s.onlineInfo()
	if err != nil {
		return LoginResult{}, err
	}

	sid, cookies := sessionCookies(s)
	return LoginResult{
		Username: username,
		SID:      sid,
		Cookies:  cookies,
	}, nil
}

func sessionCookies(s *Session) (string, []Cookie) {
	cookies := make([]Cookie, 0)
	sid := ""
	for _, cookie := range s.client.Jar.Cookies(&url.URL{Host: s.baseHost, Scheme: "https"}) {
		if cookie.Name == "sid" {
			sid = cookie.Value
		}
		cookies = append(cookies, Cookie{
			Host:   s.baseHost,
			Scheme: "https",
			Name:   cookie.Name,
			Value:  cookie.Value,
		})
	}
	return sid, cookies
}
