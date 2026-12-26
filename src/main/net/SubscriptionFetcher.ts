import { session } from 'electron';
import { subscriptionUrl } from './Profiles';
import { readSubscription, parseUsage } from './SubscriptionBody';

export interface SubscriptionFetchResult {
  content: string;
  userInfo?: {
    upload?: number;
    download?: number;
    total?: number;
    expire?: number;
  };
}

export class SubscriptionFetcher {
  private static readonly USER_AGENTS = [
    'sing-box/1.14.3',
    'ClashMeta/1.18.0',
    'v2rayN/6.23',
  ].join(' ');

  /** Use only the system path and a running BlueWing instance. */
  static async fetch(value: string, mixedPort?: number, step?: (message:string) => void): Promise<SubscriptionFetchResult> {
    const url = subscriptionUrl(value.trim());
    if (!url) throw new Error('请使用有效的 HTTP 或 HTTPS 订阅地址');
    const attempts = [{ name:'系统网络', port:0 }];
    if (mixedPort && Number.isInteger(mixedPort) && mixedPort > 0 && mixedPort <= 65535)
      attempts.push({ name:'BlueWing', port:mixedPort });
    const failures: string[] = [];
    for (const { name, port } of attempts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      step?.('正在请求订阅 · ' + name + (port ? ' 127.0.0.1:' + port : '') + ' · 站点=' + url.origin + ' · 超时 15000 ms');
      try {
        const client = session.fromPartition('bluewing-subscription-' + port, { cache:false });
        if (port) await client.setProxy({ mode:'fixed_servers', proxyRules:'http://127.0.0.1:' + port });
        const response = await client.fetch(url.href, {
          headers: { 'User-Agent': this.USER_AGENTS, Accept:'*/*' },
          credentials:'omit', cache:'no-store', redirect:'follow', signal:controller.signal,
        });
        if (url.protocol === 'https:' && !response.url.startsWith('https://')) {
          await response.body?.cancel();
          throw new Error('订阅重定向到不安全的地址');
        }
        step?.('收到响应 · HTTP ' + response.status + ' · 重定向=' + response.redirected);
        const content = await readSubscription(response);
        step?.('读取完成 · ' + Buffer.byteLength(content) + ' B');
        return { content, userInfo: parseUsage(response.headers.get('subscription-userinfo')) };
      } catch (e) {
        const raw = e instanceof Error ? e.message : '';
        const reason = controller.signal.aborted ? '下载超时' :
          /^(HTTP \d{3}|订阅内容为空|订阅过大|订阅重定向到不安全的地址|返回了网页)$/.test(raw) ? raw :
          /ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(raw) ? '域名解析失败' :
          /ERR_CERT|SSL|TLS/.test(raw) ? '证书校验失败' : '网络连接失败';
        failures.push(name + ' · ' + reason);
        step?.('本次下载失败 · ' + failures[failures.length-1] + ' · ' + raw);
        if (/^(HTTP 4|订阅过大|订阅重定向)/.test(reason)) break;
      } finally { clearTimeout(timer); }
    }
    throw new Error(failures.join('，'));
  }
}
