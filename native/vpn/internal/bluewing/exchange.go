package bluewing

// This recorder sees only the built-in client's own HTTP exchange. Scrub
// reusable credentials in the native process before crossing the IPC boundary.
import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"encoding/xml"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"
)

const hidden = "[REDACTED]"

func sensitive(name string) bool {
	name = strings.ToLower(strings.NewReplacer("-", "", "_", "", ".", "", " ", "").Replace(name))
	switch name {
	case "pwd", "psw", "passwd", "pass", "userpass", "userpwd", "sid", "twfid", "authinfo", "ticket",
		"randcode", "clientdata", "sso", "otp", "totp", "pin", "sms", "smscode", "mobilecode",
		"clientkey", "authcode", "verify", "vcode", "verification", "session", "sessionid", "sessionkey",
		"logininfo", "authdata", "jwt", "accesskey", "privatekey", "keymaterial", "grant", "bearer":
		return true
	}
	for _, part := range []string{"password", "passphrase", "passwd", "secret", "authorization", "cookie", "token", "captcha",
		"twfid", "verificationcode", "verifycode", "checkcode", "dynamiccode", "otpcode", "smscode", "csrf", "xsrf", "apikey", "privatekey"} {
		if strings.Contains(name, part) {
			return true
		}
	}
	return false
}

func scrubQuery(raw string) string {
	parts := strings.Split(raw, "&")
	for i, field := range parts {
		key, value, ok := strings.Cut(field, "=")
		if !ok {
			continue
		}
		decoded, err := url.QueryUnescape(key)
		if err != nil || sensitive(decoded) || strings.EqualFold(decoded, "code") {
			parts[i] = key + "=" + hidden
		} else if nested, err := url.QueryUnescape(value); err == nil && (strings.HasPrefix(nested, "https://") || strings.HasPrefix(nested, "http://")) {
			// Do not copy opaque redirect credentials into the parent URL.
			if u, err := url.Parse(nested); err == nil && (u.RawQuery != "" || u.User != nil || u.Fragment != "") {
				u.RawQuery = ""
				u.User = nil
				u.Fragment = ""
				parts[i] = key + "=" + url.QueryEscape(u.String())
			}
		}
	}
	return strings.Join(parts, "&")
}
func scrubURL(u *url.URL) string {
	next := *u
	next.User = nil
	next.RawQuery = scrubQuery(next.RawQuery)
	next.Fragment = ""
	next.RawFragment = ""
	return next.String()
}
func scrubHeaders(h http.Header) http.Header {
	out := h.Clone()
	for k, values := range out {
		for i, value := range values {
			if sensitive(k) {
				values[i] = hidden
				continue
			}
			if strings.EqualFold(k, "location") || strings.EqualFold(k, "referer") || strings.EqualFold(k, "content-location") {
				if u, err := url.Parse(value); err == nil {
					values[i] = scrubURL(u)
				} else {
					values[i] = hidden
				}
			}
		}
	}
	return out
}

var plainSecrets = regexp.MustCompile(`(?i)(\b(?:password|passwd|pwd|passphrase|psw|otp|totp|sid|twfid|token|access[_-]?token|session[_-]?id|csrf[_-]?rand[_-]?code|verification[_-]?code|captcha|authorization|cookie|api[_-]?key|secret)\s*[:=]\s*|(?:bearer|basic)\s+)(?:"[^"]*"|'[^']*'|[^\s,;&<]+)`)
var urlText = regexp.MustCompile(`https?://[^\s<>"']+`)

func scrubText(text string) string {
	text = urlText.ReplaceAllStringFunc(text, func(s string) string {
		u, e := url.Parse(s)
		if e != nil {
			return hidden
		}
		return scrubURL(u)
	})
	return plainSecrets.ReplaceAllString(text, "${1}"+hidden)
}

// A streaming decoder preserves duplicate JSON keys, number precision, field
// order and all whitespace outside the values that actually need masking.
func scrubJSON(raw []byte, request bool) (string, bool) {
	if !json.Valid(raw) {
		return "", false
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var b strings.Builder
	var keep int
	var walk func(int) bool
	walk = func(depth int) bool {
		if depth > 96 {
			return false
		}
		token, err := d.Token()
		if err != nil {
			return false
		}
		switch v := token.(type) {
		case json.Delim:
			for d.More() {
				if v == '{' {
					field, err := d.Token()
					if err != nil {
						return false
					}
					name, ok := field.(string)
					if !ok {
						return false
					}
					if sensitive(name) || (request && strings.EqualFold(name, "code")) {
						var value json.RawMessage
						if d.Decode(&value) != nil {
							return false
						}
						end := int(d.InputOffset())
						b.Write(raw[keep : end-len(value)])
						b.WriteString(`"[REDACTED]"`)
						keep = end
						continue
					}
				}
				if !walk(depth + 1) {
					return false
				}
			}
			if _, err := d.Token(); err != nil {
				return false
			}
		case string:
			if strings.Contains(v, "-----BEGIN ") && strings.Contains(v, "PRIVATE KEY") {
				return false
			}
			if cleaned := scrubText(v); cleaned != v {
				end := int(d.InputOffset())
				start := end - 2
				for ; start >= keep; start-- {
					if raw[start] != '"' {
						continue
					}
					n := 0
					for i := start - 1; i >= keep && raw[i] == '\\'; i-- {
						n++
					}
					if n%2 == 0 {
						break
					}
				}
				if start < keep {
					return false
				}
				replacement, _ := json.Marshal(cleaned)
				b.Write(raw[keep:start])
				b.Write(replacement)
				keep = end
			}
		}
		return true
	}
	if !walk(0) {
		return "", false
	}
	b.Write(raw[keep:])
	return b.String(), true
}

var sensitiveAttribute = regexp.MustCompile(`(?i)([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')`)

func scrubXML(raw []byte) (string, bool) {
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	var b strings.Builder
	for {
		start := decoder.InputOffset()
		token, err := decoder.RawToken()
		if err == io.EOF {
			return b.String(), true
		}
		if err != nil {
			return "", false
		}
		text := string(raw[start:decoder.InputOffset()])
		switch v := token.(type) {
		case xml.StartElement:
			text = sensitiveAttribute.ReplaceAllStringFunc(text, func(s string) string {
				m := sensitiveAttribute.FindStringSubmatch(s)
				if sensitive(m[1]) {
					return m[1] + m[2] + `"[REDACTED]"`
				}
				return s
			})
			if sensitive(v.Name.Local) && !strings.HasSuffix(text, "/>") {
				b.WriteString(text)
				b.WriteString(hidden)
				depth := 1
				for depth > 0 {
					pos := decoder.InputOffset()
					item, e := decoder.RawToken()
					if e != nil {
						return "", false
					}
					switch item.(type) {
					case xml.StartElement:
						depth++
					case xml.EndElement:
						depth--
						if depth == 0 {
							b.Write(raw[pos:decoder.InputOffset()])
						}
					}
				}
				continue
			}
		case xml.CharData:
			text = scrubText(text)
		}
		b.WriteString(text)
	}
}

// Failed logins often return malformed XML, HTML, a proxy banner, or a
// truncated JSON document. Keep those bytes readable instead of replacing
// the evidence with a parse error.
var looseJSON = regexp.MustCompile(`(?i)"([\w.-]+)"\s*:\s*("(?:\\.|[^"\\])*"?|[^,}\r\n]+)`)
var looseXML = regexp.MustCompile(`(?i)<([\w:.-]+)(?:\s+[^>]*)?>(?:<!\[CDATA\[)?[^<]*`)
var htmlField = regexp.MustCompile(`(?is)<input\b[^>]*>`)
var fieldValue = regexp.MustCompile(`(?i)\bvalue\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)`)

func scrubFallback(text string) string {
	text = looseJSON.ReplaceAllStringFunc(text, func(s string) string {
		m := looseJSON.FindStringSubmatch(s)
		if sensitive(m[1]) {
			return s[:len(s)-len(m[2])] + `"[REDACTED]"`
		}
		return s
	})
	text = looseXML.ReplaceAllStringFunc(text, func(s string) string {
		m := looseXML.FindStringSubmatch(s)
		if sensitive(m[1]) {
			return s[:strings.Index(s, ">")+1] + hidden
		}
		return s
	})
	text = htmlField.ReplaceAllStringFunc(text, func(s string) string {
		if sensitive(s) || strings.Contains(strings.ToLower(s), "hidden") {
			return fieldValue.ReplaceAllString(s, `value="[REDACTED]"`)
		}
		return s
	})
	return scrubText(text)
}
func bodyText(raw string, h http.Header, request, truncated bool) (string, string) {
	if truncated && request {
		return "", "请求体超过单侧报文上限"
	}
	if raw == "" {
		return "", ""
	}
	if strings.HasPrefix(raw, "\x1f\x8b") {
		gz, err := gzip.NewReader(strings.NewReader(raw))
		if err != nil {
			return "", "无法解析 gzip"
		}
		data, err := io.ReadAll(io.LimitReader(gz, diagnosticBodyLimit+1))
		_ = gz.Close()
		if err != nil || len(data) > diagnosticBodyLimit {
			return "", "gzip 数据不完整或过大"
		}
		raw = string(data)
	}
	if !utf8.ValidString(raw) || strings.IndexByte(raw, 0) >= 0 {
		return "", "二进制内容"
	}
	ct := strings.ToLower(h.Get("Content-Type"))
	text := strings.TrimSpace(raw)
	if truncated {
		return scrubFallback(raw), "响应超过 16 MiB，显示已记录部分"
	}
	if strings.HasPrefix(strings.ToLower(text), "<html") || strings.HasPrefix(strings.ToLower(text), "<!doctype") {
		return scrubFallback(raw), ""
	}
	switch {
	case strings.Contains(ct, "json") || strings.HasPrefix(text, "{") || strings.HasPrefix(text, "["):
		if s, ok := scrubJSON([]byte(raw), request); ok {
			return s, ""
		}
		return scrubFallback(raw), "JSON 不完整，保留收到的文本"
	case strings.HasPrefix(text, "<"):
		if s, ok := scrubXML([]byte(raw)); ok {
			return s, ""
		}
		return scrubFallback(raw), "标记内容不完整，保留收到的文本"
	case strings.Contains(ct, "x-www-form-urlencoded") || request && strings.Contains(raw, "="):
		return scrubQuery(raw), ""
	case strings.Contains(ct, "multipart") || strings.Contains(raw, "-----BEGIN "):
		return "", "附件或密钥内容"
	case request:
		return scrubFallback(raw), ""
	default:
		return scrubText(raw), ""
	}
}
