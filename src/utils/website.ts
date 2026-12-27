import { isValidDomain, isValidIpLiteral } from './ip';
import type { WebsiteInput } from '../types/website';

export const targets = [
  ['Codex', 'chatgpt.com'], ['GitHub', 'github.com'], ['Figma', 'www.figma.com'], ['YouTube', 'www.youtube.com'],
] as const;

// Shared validation runs in the UI and again at the privileged boundary.
// Never pass signed query parameters, fragments or user info to a worker.
export function websiteInput(input: WebsiteInput): WebsiteInput {
  if (!input || ![0, 60, 300].includes(input.seconds) || typeof input.url !== 'string' ||
      input.url.length > 4096 || /[\u0000-\u001f\\\u007f]/.test(input.url)) throw Error('请输入有效的公网网址。');
  const raw = input.url.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][\w+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw);
  } catch { throw Error('请输入有效的域名或网址。'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:' || url.port)
    throw Error('仅支持标准端口的 HTTPS 或 HTTP 网站。');
  if (url.username || url.password || /^(?:https?:\/\/)?[^/?#]*@/i.test(raw)) throw Error('网址不能包含账号或密码。');
  const host = url.hostname.replace(/\.$/, '');
  if (!isValidDomain(host) || !host.includes('.') || host.endsWith('.') || isValidIpLiteral(host) ||
      /\.(?:local|lan|localdomain|localhost|internal|corp|intranet|home|home\.arpa|test|example|invalid|onion|arpa)$/i.test(host))
    throw Error('请使用公网域名。内网、IP 地址和企业资源不参与对比。');
  url.hostname = host;
  url.hash = url.search = '';
  if (url.href.length > 4096) throw Error('网址过长，请缩短路径。');
  return { url: url.href, seconds: input.seconds };
}
