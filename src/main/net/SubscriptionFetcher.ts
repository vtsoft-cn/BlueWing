import { session } from 'electron';
import type { Subscription } from '../../types';
import { subscriptionUrl } from './Profiles';
import { readSubscription, parseUsage, subscriptionFailure } from './SubscriptionBody';

export interface SubscriptionFetchResult {
  content: string;
  userInfo?: Subscription['userInfo'];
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
        const reason = subscriptionFailure(e, controller.signal.aborted);
        failures.push(name + ' · ' + reason);
        step?.('本次下载失败 · ' + failures[failures.length-1]);
        if (/^(HTTP 4|订阅过大|订阅重定向)/.test(reason)) break;
      } finally { clearTimeout(timer); }
    }
    throw new Error(failures.join('，'));
  }
}
