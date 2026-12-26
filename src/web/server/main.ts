import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { parseArgs } from 'node:util';
import { Access, generatePassword } from './access';
import { handler } from './http';
import { listener } from './listener';
import { Manager } from './manager';
import { dataDirectory } from './storage';

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true, strict: true,
    options: { public: { type: 'string' }, port: { type: 'string' }, cert: { type: 'string' },
      key: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const command = positionals[0] ?? 'serve';
  if (values.help) {
    console.log([
      'BlueWing 网页管理端',
      './bluewing-web init                         首次生成管理密码',
      './bluewing-web                              仅通过本机访问',
      './bluewing-web --public <IP或域名>           开启 HTTPS 管理入口',
      '    [--port 8787] [--cert 证书绝对路径 --key 私钥绝对路径]',
      './bluewing-web reset-password               重新生成密码并使旧会话失效',
    ].join('\n'));
    return;
  }
  if (positionals.length > 1 || !['init', 'serve', 'reset-password'].includes(command))
    throw Error('命令无效，请使用 ./bluewing-web --help 查看用法。');
  const dir = dataDirectory();
  const file = path.join(dir, 'auth');
  if (command === 'init' && fs.existsSync(file)) throw Error('已有管理密码。如需更换，请运行 ./bluewing-web reset-password');
  if (command === 'reset-password' || !fs.existsSync(file)) {
    if (command === 'serve' && !process.stdout.isTTY) throw Error('请先在 Linux 终端执行 ./bluewing-web init 生成管理密码。');
    const password = generatePassword(file, command === 'reset-password');
    console.log('管理密码只显示本次，请妥善保存。\n' + password);
  }
  if (command !== 'serve') return;

  process.env.BLUEWING_DATA_DIR = dir;
  const { tls, bind, hosts, port } = listener(dir, values);
  const scheme = tls ? 'https' : 'http';
  const manager = new Manager(dir, port, fs.readFileSync('version.txt', 'utf8').trim());
  const request = handler(manager, new Access(file), hosts, scheme);
  const opts = { headersTimeout: 10_000, requestTimeout: 20_000, keepAliveTimeout: 5000 };
  const server = tls ? https.createServer({ ...opts, ...tls, minVersion: 'TLSv1.2' }, request) : http.createServer(opts, request);
  server.maxConnections = 80;
  server.setTimeout(25_000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bind, () => resolve());
  });
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    server.close();
    server.closeAllConnections();
    await manager.shutdown();
  }
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
  console.log('管理入口  ' + scheme + '://' + hosts[0] + '/');
  console.log('密码遗失时请在这台机器上运行 ./bluewing-web reset-password');
  await manager.init();
}

main().catch(error => {
  console.error(error.code === 'EADDRINUSE' ? '管理端口已占用，请使用 --port 指定其他端口。' : error.message);
  process.exitCode = 1;
});
