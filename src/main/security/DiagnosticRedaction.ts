const unsafeKeys = /password|passphrase|passwd|secret|token|cookie|authorization|body|headers|session|credential|private.?key|verification.?code|^value$|^otp$|^pin$|captcha|twfid|csrf|^sid$|username/i;
const mask = '[REDACTED]';

// Keep the failure verbatim where possible. Auth XML can include cookies,
// random values and session handles interspersed with the actual diagnosis.
function responseEvidence(body: string) {
  const evidence: string[] = [];
  const fields = /<(ErrorCode|ErrorMsg|Message|Note|Result|Status|Reason|FaultString|Description|Title)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  for (const m of body.matchAll(fields)) {
    const text = m[2].replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').trim();
    if (text && !/[<>]/.test(text)) evidence.push(m[1] + '=' + text);
    if (evidence.length === 10) break;
  }
  return evidence.join(' · ') || '[已省略响应内容]';
}

function safeLocation(raw: string) {
  try {
    const url = new URL(raw);
    if (!/^(?:https?|wss?):$/.test(url.protocol)) return '[已省略节点链接]';
    // Never retain opaque subscription paths, userinfo, query or fragment.
    const isApi = /^\/(?:por|auth|api|vpn|login|gateway|resource|cgi-bin)(?:\/|$)/i.test(url.pathname);
    const parts = url.pathname.split('/').slice(1);
    const path = isApi && parts.every(p => /^[a-z][a-z0-9_.-]{0,31}$|^$/i.test(p)) &&
      !/(?:token|secret|session|subscribe|subscription|\/sub\/|\/key\/)/i.test(url.pathname)
      ? url.pathname : url.pathname === '/' ? '' : '/…';
    return url.origin + path + (url.search || url.hash ? '?…' : '');
  } catch { return '[已省略链接]'; }
}

// Provider failures belong to the local connection record. Keep their paths,
// line breaks, correlation IDs and response text, including non-secret queries.
export function redactVpnFailure(text: string): string {
  return removeCredentials(text
    .replace(/-----BEGIN [\w ]*KEY-----[\s\S]*/i, mask)
    .replace(/(https?:\/\/)[^\s\/"'<>@]+@/gi, '$1' + mask + '@')
    .replace(/(<(password|passwd|passphrase|otp|twfid|cookie|authorization|captcha|(?:\w+_)?token|csrf_rand_code)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi, '$1' + mask + '$3'));
}

function removeCredentials(text: string): string {
  return text
    .replace(/((?:authorization|proxy-authorization|(?:set-)?cookie)["']?\s*[:=]\s*)[^\r\n]*/gi, '$1' + mask)
    .replace(/((?:bearer|basic)\s+)[a-z\d._~+/=-]+/gi,'$1' + mask)
    .replace(/((?:\b(?:password|passwd|passphrase|pwd|secret|authorization|cookie|sid|otp|totp|pin|twfid|captcha|code_verifier|csrf_rand_code|(?:[a-z]+[_-]?)?token|(?:api|private|access)[_-]?key|username|verification[_-]?code)\b|密码|验证码|口令)["']?\s*[:=：]\s*)("(?:\\.|[^"\\\r\n])*"|'[^\r\n']*'|[^\s,;&}]+)/gi, '$1' + mask);
}

export function redactLogMessage(text: string): string {
  return removeCredentials(text.slice(0, 16384)
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
    .replace(/-----BEGIN [\w ]*KEY-----[\s\S]*/i, mask)
    .replace(/(?:<\?xml\b|<(?:auth|TwfID|html|CSRF_RAND_CODE|password|token)\b)[\s\S]*/i, responseEvidence)
    .replace(/\b(?:ss|ssr|vless|vmess|trojan|tuic|hysteria2?|hy2|socks5?|wireguard|naive|http|https|wss?):\/\/[^\s"'<>\u3000]+/gi, safeLocation)
    .replace(/((?:request|response)[_-]?(?:body|headers?)["']?\s*[:=]\s*)[^\r\n]*/gi, '$1' + mask))
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[ID]')
    .replace(/([a-z]:[\\/]Users[\\/])[^\\/\s]+/gi,'$1[用户]')
    .replace(/[\r\n\t]+/g,' ').trim();
}

export function redactDiagnostic(value: unknown, key = '', depth = 0): unknown {
  if (depth > 7 || unsafeKeys.test(key)) return mask;
  if (Array.isArray(value)) return value.slice(0, 256).map(v => redactDiagnostic(v,'',depth+1));
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).slice(0, 256).map(([k,v]) => [k, redactDiagnostic(v,k,depth+1)]));
  if (typeof value === 'string') return redactLogMessage(value);
  return value;
}
