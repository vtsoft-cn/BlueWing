import type { Subscription } from '../../types';
import { formatBytes } from './format';

const hour = 3_600_000;
const day = 24 * hour;
const counter = (n?: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// Subscription headers are a snapshot from the provider. A partial header
// can tell us when a plan expires without saying anything about its balance.
export function subscriptionUsage(info: Subscription['userInfo'], now = Date.now()) {
  if (!info) return;
  const { upload, download, total, expire } = info;
  const quota = counter(total) ? total : 0;
  const used = counter(upload) && counter(download) ? upload + download : undefined;
  const remaining = quota && used !== undefined ? Math.max(0, quota - used) : undefined;
  const low = remaining !== undefined && remaining <= quota / 10;
  const expiry = counter(expire) && expire > 0 && expire <= 253402300799 ? expire * 1000 : undefined;
  const left = expiry ? expiry - now : Infinity;
  const time = !expiry ? '' : left <= 0 ? '已到期' : left < hour ? '不足 1 小时'
    : left < day ? '剩 ' + Math.ceil(left / hour) + ' 小时' : '剩 ' + Math.ceil(left / day) + ' 天';
  const balance = remaining === undefined ? '' : remaining === 0 ? '流量已用完' : '剩 ' + formatBytes(remaining);
  const traffic = used !== undefined ? '已用 ' + formatBytes(used) + (quota ? ' / ' + formatBytes(quota) : '')
    : counter(download) ? '已下载 ' + formatBytes(download) : counter(upload) ? '已上传 ' + formatBytes(upload)
    : quota ? '总流量 ' + formatBytes(quota) : '';
  if (!time && !traffic) return;
  const soon = left <= 3 * day;
  const alert = left <= 0 ? '订阅已到期' : remaining === 0 ? '订阅流量已用完'
    : soon ? '订阅' + time : low ? '订阅流量' + balance : '';
  return { traffic, balance, low, expiry, time, soon, alert,
    fraction: remaining !== undefined ? 1 - remaining / quota : undefined };
}
