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

async function fixture(t: TestContext, asset: (signal: AbortSignal) => Promise<Response>, confirm = async () => true) {
  const directory = await mkdtemp(path.join(tmpdir(), 'bluewing-updates-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const changes: AppUpdateState[] = [], launched: string[] = [], requests: string[] = [];
  const manager = new AppUpdates({
    current: '1.0.0', directory, confirm,
    notify: state => changes.push(state),
    request: async (url, signal) => {
      requests.push(url);
      if (url === latestRelease) return Response.json(release());
      assert.equal(url, release().assets[0].browser_download_url);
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
