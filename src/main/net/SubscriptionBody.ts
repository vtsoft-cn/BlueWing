const limit = 10 * 1024 * 1024;

export async function readSubscription(res: Response): Promise<string> {
  if (!res.ok || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel();
    throw new Error(res.ok ? '订阅过大' : 'HTTP ' + res.status);
  }
  if (!res.body) throw new Error('订阅内容为空');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  const parts: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new Error('订阅过大');
      }
      parts.push(decoder.decode(value, { stream:true }));
    }
  } finally { reader.releaseLock(); }
  parts.push(decoder.decode());
  const text = parts.join('').trim();
  if (!text) throw new Error('订阅内容为空');
  if (/^<(?:!doctype|html|body|script)\b/i.test(text)) throw new Error('返回了网页');
  return text;
}

export function parseUsage(header: string | null) {
  const info: Partial<Record<'upload'|'download'|'expire'|'total',number>> = {};
  for (const pair of header?.split(';') || []) {
    const [rawKey, rawVal] = pair.split('=');
    const key = rawKey.trim().toLowerCase();
    const value = Number(rawVal);
    if (!rawVal?.trim() || !Number.isSafeInteger(value) || value < 0) continue;
    if (key === 'upload' || key === 'download' || key === 'total' || key === 'expire') info[key] = value;
  }
  return Object.keys(info).length ? info : undefined;
}
