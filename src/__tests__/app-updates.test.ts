import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AppUpdateState } from '../types/updates';
import { parseRelease, latestRelease } from '../main/net/AppRelease';
import { AppUpdates, updateRequestAllowed } from '../main/net/AppUpdates';

const bytes = 'example Windows installer fixture';
function release(v = '1.10.0') {
  const file = 'BlueWing-' + v + '-Setup.exe';
  return {
    tag_name: 'v' + v, draft: false, prerelease: false, body: '**更新**\n\n- 改进体验',
    assets: [{ name: file, state: 'uploaded', size: bytes.length,
      digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      browser_download_url: 'https://github.com/vtsoft-cn/BlueWing/releases/download/v' + v + '/' + file }],
  };
}

test('updates: numeric versions, previews, stable channel and no downgrade', () => {
  for (const current of ['1.1.0', '1.1.1-preview.1', '1.1.1'])
    assert.equal(parseRelease(release('1.2.0'), current)?.version, '1.2.0');
  assert.equal(parseRelease(release(), '1.9.99')?.version, '1.10.0');
  assert.equal(parseRelease(release(), '1.10.0-rc.1')?.notes, '更新\n\n- 改进体验');
  assert.equal(parseRelease(release(), '1.10.0+build.2'), undefined);
  assert.equal(parseRelease({ ...release(), assets: [] }, '1.10.1'), undefined);
  for (const entry of [null, {}, { ...release(), draft: true }, { ...release(), prerelease: true },
    release('1.10.0-rc.1'), release('../2.0.0'), release('2.00.0')])
    assert.throws(() => parseRelease(entry, '1.0.0'));
});

test('updates: keep the entire release note for the scrollable details view', () => {
  const body = '- 更新说明\n'.repeat(550) + '最后一项';
  assert.equal(parseRelease({ ...release(), body }, '1.0.0')?.notes, body);
});

test('updates: accept only canonical assets, GitHub delivery URLs and valid digests', () => {
  const original = release(), file = original.assets[0];
  assert.ok(updateRequestAllowed(latestRelease));
  assert.ok(updateRequestAllowed(file.browser_download_url));
  assert.ok(updateRequestAllowed('https://release-assets.githubusercontent.com/x?foo=1'));
  for (const url of ['https://github.com/other/other/file.exe', 'http://objects.githubusercontent.com/x',
    'https://release-assets.githubusercontent.com.invalid', file.browser_download_url + '?other',
    file.browser_download_url.replace('/v1.10.0/', '/v1.1.0/'), 'https://foo@objects.githubusercontent.com/a']) {
    assert.equal(updateRequestAllowed(url), false);
  }
  for (const patch of [{ name: 'install.exe' }, { state: 'new' }, { size: -42 }, { size: 2**31 }, { digest: 'sha256:abcd' },
    { browser_download_url: 'https://example.org/' + file.name }]) {
    assert.throws(() => parseRelease({ ...original, assets: [{ ...file, ...patch }] }, '1.0.0'));
  }
});

async function fixture(t: TestContext, asset: (signal: AbortSignal) => Promise<Response>, confirm = async () => true,
  feed = () => Response.json(release())) {
  const directory = await mkdtemp(path.join(tmpdir(), 'bluewing-updates-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const changes: AppUpdateState[] = [], launched: string[] = [], requests: string[] = [];
  const manager: AppUpdates = new AppUpdates({
    current: '1.0.0', directory, confirm,
    notify: state => changes.push(state),
    request: async (url, signal) => {
      requests.push(url);
      if (url === latestRelease) return feed();
      assert.equal(url, release(manager.snapshot().version).assets[0].browser_download_url);
      return asset(signal);
    },
    launch: async file => { launched.push(await readFile(file, 'utf8')); return ''; },
  });
  await manager.install();
  await manager.download();
  await Promise.all([manager.check(), manager.check()]);
  assert.deepEqual(requests, [latestRelease]);
  assert.equal(manager.snapshot().phase, 'available');
  return { manager, directory, changes, launched, requests };
}

test('updates: refresh pending offers on About, coalescing automatic checks but not manual checks', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let offered = '1.1.1';
  const { manager, requests } = await fixture(t, async () => new Response(bytes), undefined,
    () => Response.json(release(offered)));
  offered = '1.2.0';
  await manager.check('auto');
  assert.equal(requests.length, 1);
  await manager.check();
  assert.equal(manager.snapshot().version, '1.2.0');
  offered = '1.2.1';
  now += 60_000;
  await Promise.all([manager.check('auto'), manager.check('auto')]);
  assert.equal(manager.snapshot().version, '1.2.1');
  assert.deepEqual(requests, [latestRelease, latestRelease, latestRelease]);
});

test('updates: recheck after downloading, keep the same verified asset on failure, never install it for a newer release', async t => {
  let offered = '1.1.1';
  const { manager, requests, launched } = await fixture(t, async () => new Response(bytes), undefined,
    () => offered ? Response.json(release(offered)) : new Response(null, { status: 503 }));
  await manager.download();
  offered = '';
  await manager.check();
  assert.equal(manager.snapshot().phase, 'ready');
  assert.match(manager.snapshot().error!, /503.*上次/);
  offered = '1.1.1';
  await manager.check();
  assert.equal(manager.snapshot().phase, 'ready');
  assert.equal(manager.snapshot().error, undefined);
  offered = '1.2.0';
  await manager.check();
  assert.equal(manager.snapshot().version, '1.2.0');
  assert.equal(manager.snapshot().phase, 'available');
  await manager.install();
  assert.equal(launched.length, 0);
  assert.deepEqual(requests.filter(url => url !== latestRelease), [release('1.1.1').assets[0].browser_download_url]);
  await manager.download();
  assert.equal(requests.at(-1), release('1.2.0').assets[0].browser_download_url);
  await manager.install();
  assert.deepEqual(launched, [bytes]);
});

test('updates: invalidate a replaced installer under the same tag and clear a withdrawn offer', async t => {
  let meta = release();
  const { manager, launched } = await fixture(t, async () => new Response(bytes), undefined, () => Response.json(meta));
  await manager.download();
  meta.assets[0].digest = 'sha256:' + '0'.repeat(64);
  await manager.check();
  assert.equal(manager.snapshot().phase, 'available');
  await manager.install();
  assert.deepEqual(launched, []);
  meta = release('1.0.0');
  await manager.check();
  assert.deepEqual(manager.snapshot(), { phase: 'current' });
});

test('updates: checking is metadata-only, stream once, keep ready across cancelled confirmation', async t => {
  let confirmed = false;
  const { manager, changes, launched, requests } = await fixture(t, async () => new Response(
    new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from(bytes.slice(0, 8)));
      controller.enqueue(Buffer.from(bytes.slice(8)));
      controller.close();
    } })
  ), async () => confirmed);
  await Promise.all([manager.download(), manager.download(), manager.check()]);
  assert.equal(requests.length, 2);
  assert.equal(manager.snapshot().phase, 'ready');
  const progress = changes.filter(s => s.phase === 'downloading');
  assert.equal(progress[0]?.received, 0);
  assert.ok(progress.some(s => s.received === 8 && s.size === bytes.length));
  assert.ok(progress.every((s, i) => s.received! >= (progress[i - 1]?.received ?? 0) && s.received! <= s.size!));
  await manager.install();
  assert.equal(manager.snapshot().phase, 'ready');
  assert.deepEqual(launched, []);
  confirmed = true;
  await Promise.all([manager.install(), manager.install()]);
  assert.deepEqual(launched, [bytes]);
  assert.equal(manager.snapshot().phase, 'opened');
});

test('updates: no launch when bytes were replaced after download', async t => {
  const { manager, directory, launched } = await fixture(t, async () => new Response(bytes));
  await manager.download();
  await writeFile(path.join(directory, (await readdir(directory))[0], release().assets[0].name), 'X' + bytes.slice(1));
  await manager.install();
  assert.equal(manager.snapshot().phase, 'available');
  assert.match(manager.snapshot().error!, /重新下载/);
  assert.equal(launched.length, 0);
});

test('updates: clean partial, oversized, altered and failed downloads, allow retry', async t => {
  const responses = [new Response('x'), new Response(bytes + 'x'), new Response(bytes.toUpperCase()),
    new Response(null, { status: 403 }), new Response(bytes)];
  const { manager, directory, launched } = await fixture(t, async () => responses.shift()!);
  for (let n=0;n<4;n++) {
    await manager.download();
    assert.equal(manager.snapshot().phase, 'available');
    assert.ok(manager.snapshot().error);
    await manager.install();
    assert.deepEqual(await readdir(directory), []);
  }
  assert.equal(launched.length, 0);
  await manager.download();
  assert.equal(manager.snapshot().phase, 'ready');
});

test('updates: cancellation removes the partial file with no error and keeps the badge', async t => {
  const { manager, directory } = await fixture(t, signal => new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const pending = manager.download();
  manager.cancel();
  await pending;
  assert.equal(manager.snapshot().error, undefined);
  assert.equal(manager.snapshot().phase, 'available');
  assert.deepEqual(await readdir(directory), []);
});
