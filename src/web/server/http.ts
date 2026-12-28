import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { RequestError } from './storage';
import type { Access } from './access';
import type { Manager } from './manager';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
};

function assets() {
  const files = new Map<string, { type: string; data: Buffer; gzip?: Buffer }>();
  function add(url: string, file: string) {
    const type = types[path.extname(file)];
    if (!type) return;
    const data = fs.readFileSync(file);
    // Compress only static text, once per server. Never compress user data,
    // authentication responses or already encoded images.
    const gzip = data.length >= 1024 && (type.startsWith('text/') || type === 'image/svg+xml')
      ? gzipSync(data) : undefined;
    files.set(url, { type, data, gzip });
  }
  add('/', 'public/index.html');
  for (const name of fs.readdirSync('public/assets')) add('/assets/' + name, path.join('public/assets', name));
  return files;
}

async function body(req: IncomingMessage, limit: number) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new RequestError('请求类型无效。', 415);
  const bytes: Buffer[] = [];
  let size = 0;
  for await (const data of req) {
    if ((size += data.length) > limit) throw new RequestError('请求内容过长。', 413);
    bytes.push(data);
  }
  try {
    const value = JSON.parse(Buffer.concat(bytes).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  } catch { throw new RequestError('请求内容无效。'); }
}

export function handler(manager: Manager, access: Access, hosts: string[], scheme: string) {
  const files = assets();
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const json = (value: unknown) => res.end(JSON.stringify(value));
    try {
      const host = req.headers.host?.toLowerCase() || '';
      const origin = req.headers.origin;
      const url = req.url || '';
      if (!hosts.includes(host) || ((origin !== undefined || req.method === 'POST') && origin !== scheme + '://' + host) ||
        (req.headers['sec-fetch-site'] && !['none','same-origin'].includes(req.headers['sec-fetch-site'])))
        throw new RequestError('请使用终端显示的管理地址访问。', 403);
      if (req.method === 'GET' && files.has(url)) {
        const file = files.get(url)!;
        // Vite fingerprints static art, CSS and JS. Never cache the entry
        // document, login responses, errors or any authenticated data.
        if (url.startsWith('/assets/')) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        res.setHeader('Content-Type', file.type);
        if (file.gzip) {
          res.setHeader('Vary', 'Accept-Encoding');
          const gzip = /(?:^|,)\s*gzip\s*(?:;\s*q\s*=\s*([\d.]+))?\s*(?:,|$)/i.exec(req.headers['accept-encoding'] || '');
          if (gzip && Number(gzip[1] ?? 1) > 0) {
            res.setHeader('Content-Encoding', 'gzip');
            return res.end(file.gzip);
          }
        }
        return res.end(file.data);
      }
      if (!url.startsWith('/api/')) throw new RequestError('页面不存在。', 404);
      if (req.method === 'POST' && url === '/api/login') {
        const input = await body(req, 1024);
        return json({ token: await access.login(req.socket.remoteAddress || '', input.password) });
      }
      const auth = req.headers.authorization;
      const { token, owner } = access.require(auth);
      const traffic = /^\/api\/traffic(?:\?since=(\d{1,16}))?$/.exec(url);
      if (req.method === 'GET' && traffic) return json(manager.traffic(Number(traffic[1] || 0)));
      const resources = /^\/api\/vpn\/resources\/([a-f0-9-]{36})\/(\d{1,16})$/.exec(url);
      if (req.method === 'GET' && resources) return json(manager.resources(resources[1], Number(resources[2])));
      if (req.method === 'GET' && (url === '/api/state' || url === '/api/logs')) return json(manager.snapshot(url === '/api/logs', owner));
      if (req.method === 'POST' && url === '/api/logout') {
        manager.endSession(owner);
        access.logout(token);
        return json({ ok: true });
      }
      const quality = /^\/api\/quality\/(start|read|cancel)$/.exec(url);
      if (req.method === 'POST' && quality) {
        const input = await body(req,8192);
        access.require(auth,quality[1]!=='read');
        return json(manager.quality(owner,quality[1],input));
      }
      const website = /^\/api\/website\/(start|read|cancel)$/.exec(url);
      if (req.method === 'POST' && website) {
        const input = await body(req, 8192);
        access.require(auth, website[1] !== 'read');
        return json(manager.website(owner, website[1], input));
      }
      if (req.method === 'POST' && url === '/api/lookup') {
        const input = await body(req,1024);
        access.require(auth);
        return json(await manager.lookup(input?.host));
      }
      if (req.method === 'POST' && url === '/api/preview') {
        const {command,revision}=await body(req,8192);
        access.require(auth,true);
        return json(manager.preview(command,revision));
      }
      if (req.method === 'POST' && url === '/api/sync/generate') {
        const input = await body(req,1024);
        access.require(auth,true);
        await access.verifyPassword(req.socket.remoteAddress || '',input.password);
        access.require(auth);
        return json(manager.generateCode(input.scope));
      }
      if (req.method === 'POST' && url === '/api/sync/receive') {
        const input = await body(req,48*1024);
        access.require(auth,true);
        return json(await manager.receiveCode(input.packet,input.choice,()=>access.require(auth)));
      }
      if (req.method === 'POST' && url === '/api/transfer') {
        const input = await body(req, 160 * 1024);
        access.require(auth, true);
        return json(manager.inspectTransfer(input.text));
      }
      if (req.method === 'POST' && url === '/api/command') {
        const { command, revision } = await body(req, 160 * 1024);
        access.require(auth, true);
        if (command?.op === 'vpn.discover') res.setTimeout(41000);
        await manager.execute(command, revision, owner);
        access.require(auth);
        return json(manager.snapshot(false, owner));
      }
      throw new RequestError('接口不存在。', 404);
    } catch (err) {
      const known = err instanceof RequestError;
      res.statusCode = known ? err.status : 500;
      return json({ error: known ? err.message : '处理失败，请检查服务器数据目录和进程权限。' });
    }
  };
}
