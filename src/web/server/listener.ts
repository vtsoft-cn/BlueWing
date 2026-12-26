import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { isIPv4 } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { readPrivate, savePrivate } from './storage';

function generatedPair(dir: string, host: string) {
  // Keep the private key on the server and the same fingerprint across restarts.
  const file = path.join(dir, 'tls-' + host + '.json');
  if (!fs.existsSync(file)) {
    const tmp = fs.mkdtempSync(path.join(dir, 'cert-'));
    const keyFile = path.join(tmp, 'key.pem');
    try {
      const cert = execFileSync('/usr/bin/openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365',
        '-subj', '/CN=BlueWing', '-addext', 'subjectAltName=' + (isIPv4(host) ? 'IP:' : 'DNS:') + host,
        '-addext', 'basicConstraints=critical,CA:FALSE', '-keyout', keyFile,
      ], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'], timeout: 15000 });
      savePrivate(file, JSON.stringify({ key: readPrivate(keyFile), cert }), true);
    } catch { throw Error('无法生成 HTTPS 证书，请检查 openssl 或使用 --cert 和 --key。'); }
    finally { fs.rmSync(keyFile, { force: true }); fs.rmdirSync(tmp); }
  }
  const pair = JSON.parse(readPrivate(file));
  return { key: pair.key as string, cert: pair.cert as string };
}

export function listener(dir: string, options: { public?: string; cert?: string; key?: string; port?: string }) {
  const port = Number(options.port ?? '8787');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('管理端口范围为 1024 至 65535。');
  const remote = options.public?.toLowerCase();
  if (options.public === undefined) {
    if (options.cert !== undefined || options.key !== undefined) throw Error('使用证书时请指定 --public 和访问地址。');
    return { bind: '127.0.0.1', port, tls: null, hosts: ['127.0.0.1:' + port, 'localhost:' + port] };
  }
  if (!remote || remote.length > 200 || remote === '0.0.0.0' ||
    (!isIPv4(remote) && (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(remote) ||
      /^[.\d]+$/.test(remote) || remote.split('.').some(part => !part || part.length > 63)))) {
    throw Error('--public 后请填写浏览器使用的实际 IPv4 地址或域名，无需协议和端口。');
  }
  if (!!options.cert !== !!options.key) throw Error('自有证书需要同时传入 --cert 和 --key。');
  const own = !!options.cert && !!options.key;
  if (own && (!path.isAbsolute(options.cert!) || !path.isAbsolute(options.key!))) throw Error('证书和私钥需要使用绝对路径。');
  const tls = own ? { key: fs.readFileSync(options.key!), cert: fs.readFileSync(options.cert!) } : generatedPair(dir, remote);
  const x509 = new X509Certificate(tls.cert);
  if (!(isIPv4(remote) ? x509.checkIP(remote) : x509.checkHost(remote))) throw Error('证书与管理地址不匹配。');
  if (Date.parse(x509.validTo) <= Date.now() || Date.parse(x509.validFrom) > Date.now()) throw Error('证书不在有效期内，请替换证书。');
  if (!own) console.log('使用本机自签证书。请在输入密码前核对浏览器证书的 SHA-256 指纹。');
  console.log('SHA-256  ' + x509.fingerprint256);
  return { bind: remote === '127.0.0.1' || remote === 'localhost' ? '127.0.0.1' : '0.0.0.0',
    port, tls, hosts: [remote + ':' + port] };
}
