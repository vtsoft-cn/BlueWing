const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createRelease, filesFor, verifyLinux, versionFromTag, releaseBody, compactAssets, versionNotes, notesFromCommits } = require('./github-release.cjs');
const { pendingMaterials } = require('./release-materials.cjs');
const { checkRuntime, verifyWintun } = require('./release-components.cjs');
const { moduleKey } = require('./release-go-sources.cjs');
const { reportingStatus } = require('./release-materials.cjs');
const { credits } = require('./release-vendor-evidence.cjs');
const { buildInstaller } = require('./windows-installer.cjs');

test('tag and local builds use one Windows x64 NSIS recipe with no implicit updater', () => {
  const local = [], ci = [];
  buildInstaller(false, (...args) => local.push(args));
  buildInstaller(true, (...args) => ci.push(args));
  assert.equal(require('../package.json').build.win.publish, null);
  assert.deepEqual(ci[0], ['dist-wrapper.js','--win','nsis','--x64','--publish','never',
    '--config.directories.output=release-ci','--config.npmRebuild=false']);
  assert.deepEqual(local[1], ci[0].map(arg => arg.replace('=release-ci', '=release')));
  assert.deepEqual(local[2], ['verify-network-release.cjs','release','BlueWingConnect-Setup.exe']);
  assert.deepEqual(ci[1], ['verify-network-release.cjs','release-ci','BlueWingConnect-Setup.exe','--require-notices']);
  assert.equal(ci.length, 2);
});

test('local portable data is restored even if packaging or installer checks fail', () => {
  for (const failing of ['dist-wrapper.js','verify-network-release.cjs']) {
    const calls = [];
    assert.throws(() => buildInstaller(false, (script, stage) => {
      calls.push([script,stage]);
      if (script === failing) throw new Error('package failure');
    }), /package failure/);
    assert.deepEqual(calls[0], ['preserve-data.js','backup']);
    assert.deepEqual(calls.at(-1), ['preserve-data.js','restore']);
  }
});

test('Legacy VPN engines are retired, including unpacked files left by a previous build', () => {
  const fs = require('node:fs'), path = require('node:path');
  const {checkDistribution} = require('./release-components.cjs');
  assert.ok(!Object.values(require('./release-inputs.json').inputs).some(x=>['openvpnAndLibraries','openconnectAndLibraries'].includes(x.group)));
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bw-bin-'));
  try {
    const sub=path.join(dir,'vpn');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub,'wintun.dll'),'fixture');
    checkDistribution(dir);
    for(const name of ['OpenVPN.exe','OpenConnect.exe','libopenconnect-5.dll','vpnc-script-win.js','vcruntime140.DLL']) {
      const file=path.join(sub,name);
      fs.writeFileSync(file,'fixture');
      assert.throws(()=>checkDistribution(dir),/retired VPN/);
      fs.unlinkSync(file);
    }
    fs.mkdirSync(path.join(sub,'openvpn'));
    assert.throws(()=>checkDistribution(dir),/retired VPN/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('a public reporting endpoint can satisfy only the reporting requirement', () => {
  const materials = require('../docs/publishing/materials.json');
  const key = 'privateSecurityContactConfigured';
  const m = {...materials,releaseOperations:{...materials.releaseOperations,[key]:false}};
  const approved = reportingStatus(()=> '{"enabled":true}');
  assert.equal(approved,true);
  const live = pendingMaterials(m,undefined,{reporting:approved});
  assert.deepEqual(live,pendingMaterials(m).filter(k=>k!==key));
  for (const query of [()=> '{"enabled":"true"}',()=> '{"enabled":false}',()=>'<html>',()=>{throw Error('timeout');}]) {
    assert.ok(pendingMaterials(m,undefined,{reporting:reportingStatus(query)}).includes(key));
  }
});

test('retired clients cannot impose a gateway acceptance prerequisite on tag builds', () => {
  const m=structuredClone(require('../docs/publishing/materials.json'));
  assert.ok(!Object.hasOwn(m.releaseOperations,'traditionalVpnGatewayValidation'));
  assert.ok(!Object.hasOwn(m.binaryRedistribution,'openconnectAndLibraries'));
  assert.deepEqual(pendingMaterials(m,undefined,{reporting:true}),[]);
  assert.ok(pendingMaterials(m,undefined,{reporting:false}).includes('privateSecurityContactConfigured'));
  m.binaryRedistribution.ruleSnapshots=false;
  assert.deepEqual(pendingMaterials(m,undefined,{reporting:true}),['ruleSnapshots']);
});

test('license notices retain attribution for identical texts', () => {
  const x=credits();
  x.add('upstream1','Example license text with a newline\r\n');
  x.add('upstream2','Example license text with a newline\n');
  assert.equal(x.render().match(/Example/g).length,1);
  assert.match(x.render(),/upstream1\nupstream2/);
});

const sha = 'f'.repeat(40);
const digest = data => 'sha256:' + createHash('sha256').update(data).digest('hex');

test('both source archives and their evidence are covered by the release file list', () => {
  const files = filesFor('1.2.3');
  for (const file of ['component-evidence.json','third-party-sources.zip','go-dependency-sources.zip','android-go-sources.zip']) {
    assert.equal(files[file], 'release-evidence/' + file);
  }
  assert.equal(new Set(Object.values(files)).size, Object.keys(files).length);
});

test('runtime lock catches replaced, removed and unexpected files while allowing core rebuilds', () => {
  const pins = {'bin/lib.dll': 'x'};
  const lib = {file:'bin/lib.dll',sha256:'x'};
  checkRuntime([lib,{file:'bin/sing-box.exe',sha256:'new'}],pins);
  for (const rows of [[],[{...lib,sha256:'y'}],[lib,{file:'bin/extra.dll',sha256:'x'}]]) {
    assert.throws(() => checkRuntime(rows,pins), /Runtime changed/);
  }
});

test('only named Wintun APIs from the vendor header pass verification', () => {
  const header = 'WINTUN_GET_ADAPTER_LUID_FUNC';
  const method = 'WintunGetAdapterLUID';
  assert.deepEqual(verifyWintun(header,{go:[method,method]}), {go:[method]});
  assert.throws(() => verifyWintun(header,{go:['WintunPrivateMethod']}),/Unknown Wintun API/);
  assert.throws(() => verifyWintun(header,{go:[]}),/Missing Wintun bindings/);
});

test('module identity follows replacements and preserves different versions', () => {
  const actual = {Path:'example.com/lib',Version:'v1.0.0',Sum:'h1:'+'a'.repeat(43)+'='};
  assert.equal(moduleKey(actual),moduleKey({Path:'old.dev/lib',Replace:actual}));
  assert.notEqual(moduleKey(actual),moduleKey({...actual,Version:'v1.0.1'}));
  assert.equal(moduleKey({Replace:{Path:'./third_party/gvisor'}}),'./third_party/gvisor');
  assert.throws(() => moduleKey({...actual,Path:'a/../../private'}));
  assert.throws(() => moduleKey({...actual,Sum:''}));
});

test('release tags produce matching Windows and Android installer names', () => {
  for (const version of ['1.0.1', '1.0.1-rc.1', '2.0.0-beta.2', '0.1.0-alpha.1']) {
    assert.equal(versionFromTag('v' + version), version);
    assert.ok(filesFor(version)[`BlueWing-${version}-Setup.exe`]);
    assert.equal(filesFor(version)[`BlueWing-${version}-Android.apk`], 'release-ci/BlueWing-Android.apk');
  }
  for (const tag of ['1.2.3', 'v1', 'v01.0.0', 'v1.0.0-rc.0', 'v2.3.65536', 'v1.2.3/a', 'v1.2.3;dir']) {
    assert.throws(() => versionFromTag(tag));
  }
});

test('missing keys, empty evidence and nonexistent paths cannot authorize publication', () => {
  const m = structuredClone(require('../docs/publishing/materials.json'));
  for (const group of [m.binaryRedistribution, m.releaseOperations]) {
    for (const key of Object.keys(group)) {
      group[key] = true;
      m.evidence[key] = 'docs/publishing/README.md';
    }
  }
  assert.deepEqual(pendingMaterials(m), []);
  delete m.binaryRedistribution.wintun;
  m.evidence.ruleSnapshots = ' ';
  m.evidence.cleanWindowsValidation = 'docs/nonexistent.md';
  assert.deepEqual(pendingMaterials(m), ['wintun', 'ruleSnapshots', 'cleanWindowsValidation']);
});

function fixture() {
  const calls = [];
  const options = {
    tag: 'v1.2.3', sha, repo: {owner: 'test', repo: 'fixture'}, pending: [],
    assets: ['setup.exe', 'SHA256SUMS.txt'], read: name => Buffer.from(name),
    find: async () => undefined,
    api: {
      getCommit: async () => ({data: {sha}}),
      createRelease: async params => {
        assert.equal(params.draft, true);
        assert.equal(params.name, params.tag_name);
        calls.push('draft');
        return {data: {id: 1, ...params}};
      },
      uploadReleaseAsset: async ({name, data}) => {
        calls.push(name);
        return {data: {state: 'uploaded', digest: digest(data)}};
      },
      updateRelease: async params => {
        assert.equal(params.draft, false);
        calls.push('publish');
        return {data: params};
      },
    },
  };
  return { options, calls };
}

test('release notes hide empty categories and omit all technical links', () => {
  const current = releaseBody(versionNotes('v1.0.1'));
  assert.deepEqual(current.match(/^\*\*.+?\*\*$/gm), ['**✨ 新增**', '**🚀 优化**', '**🔧 修复**', '**🗑️ 移除**']);
  assert.doesNotMatch(current, /https?:|SHA256|attestation|待审核|离线重建/);
  assert.doesNotMatch(releaseBody(versionNotes('v1.0.0')), /优化|修复|移除/);
  assert.throws(() => versionNotes('../v1.0.1'), /Expected/);
  assert.throws(() => releaseBody({新增: ['[link](https://example.org)']}), /link-free/);
});

test('major releases can lead with a short overview without changing routine releases', () => {
  const body = releaseBody({新增: ['主题'], 版本亮点: ['界面重构']});
  assert.equal(body, '**🌟 版本亮点**\n\n- 界面重构\n\n**✨ 新增**\n\n- 主题');
  assert.doesNotMatch(releaseBody({版本亮点: [], 修复: ['显示异常']}), /版本亮点/);
  assert.throws(() => releaseBody({版本亮点: ['https://example.org']}), /link-free/);
});

test('conventional changes provide a concise fallback without commit links or build noise', async () => {
  const {options} = fixture();
  const commits = ['feat(ui): 流量排行 (#32)', 'feat: 流量排行', 'chore: build',
    'refactor(vpn)!: 移除旧客户端', 'fix: 连接异常', 'perf: 加快启动\n\nLinks',
    'feat: https://example.org', 'fix: @reviewer'].map(message => ({commit: {message}}));
  const notes = notesFromCommits(commits);
  assert.deepEqual(notes, {新增:['流量排行'], 移除:['移除旧客户端'], 修复:['连接异常'], 优化:['加快启动']});
  const release = await createRelease({...options, notes});
  assert.equal(release.body, releaseBody(notes));
  assert.doesNotMatch(release.body, /<!--|待审核|https?:/);
});

test('Linux downloads require both architectures, correct versions, exact files and digests', () => {
  const fs = require('node:fs'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bluewing-linux-'));
  try {
    for (const arch of ['x64','arm64']) {
      const names = Object.keys(filesFor('1.2.3')).filter(n => n.includes('-Linux-') && n.includes('-' + arch + '.'));
      assert.equal(names.length, 3);
      for (const name of names) fs.writeFileSync(path.join(dir,name),name);
      fs.writeFileSync(path.join(dir, 'SHA256SUMS-' + arch + '.txt'),
        names.map(name => digest(name).slice(7) + '  ' + name + '\n').join(''));
    }
    verifyLinux('1.2.3',dir);
    assert.throws(() => verifyLinux('1.2.4',dir), /ENOENT/);
    const extra = path.join(dir,'preview.png');
    fs.writeFileSync(extra,'preview');
    assert.throws(() => verifyLinux('1.2.3',dir), /Unexpected Linux/);
    fs.unlinkSync(extra);
    const deb = path.join(dir,'BlueWing-1.2.3-Linux-Desktop-arm64.deb');
    fs.writeFileSync(deb,'changed');
    assert.throws(() => verifyLinux('1.2.3',dir), /digest mismatch/);
    fs.unlinkSync(deb);
    assert.throws(() => verifyLinux('1.2.3',dir), /ENOENT/);
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
});

test('compact downloads preserve every attested file and reject changed inputs', {skip: process.platform !== 'win32'}, () => {
  const fs = require('node:fs'), path = require('node:path'), {execFileSync} = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bluewing-compact-'));
  try {
    const inputs = Object.keys(filesFor('1.2.3'));
    const sums = names => names.map(name => digest(name).slice(7) + '  ' + name + '\n').join('');
    for (const name of [...inputs, 'provenance.jsonl', 'unrelated.log']) fs.writeFileSync(path.join(dir,name),name);
    fs.writeFileSync(path.join(dir,'SHA256SUMS.txt'), sums(inputs));
    const out = path.join(dir, 'public');
    const files = compactAssets('v1.2.3',dir,out);
    assert.deepEqual(files, [
      'BlueWing-1.2.3-Setup.exe','BlueWing-1.2.3-Android.apk',
      'BlueWing-1.2.3-Linux-Web-x64.tar.gz','BlueWing-1.2.3-Linux-Desktop-x64.tar.gz','BlueWing-1.2.3-Linux-Desktop-x64.deb',
      'BlueWing-1.2.3-Linux-Web-arm64.tar.gz','BlueWing-1.2.3-Linux-Desktop-arm64.tar.gz','BlueWing-1.2.3-Linux-Desktop-arm64.deb',
      'BlueWing-1.2.3-Sources.zip','SHA256SUMS.txt'
    ]);
    const binaries = files.slice(0,-2), android = binaries[1];
    const [archive, manifest] = files.slice(-2);
    for (const name of binaries) assert.equal(fs.readFileSync(path.join(out,name), 'utf8'), name);
    const zip = path.join(out, archive);
    assert.equal(fs.readFileSync(path.join(out,manifest), 'utf8'),
      sums(binaries) + digest(fs.readFileSync(zip)).slice(7) + '  ' + archive + '\n');
    const unpacked = path.join(dir, 'unpacked');
    fs.mkdirSync(unpacked);
    execFileSync('tar.exe', ['-xf',zip,'-C',unpacked]);
    const expected = [...inputs.slice(binaries.length), 'SHA256SUMS.txt', 'provenance.jsonl'];
    assert.deepEqual(fs.readdirSync(unpacked).sort(), expected.sort());
    for (const name of expected) assert.deepEqual(fs.readFileSync(path.join(unpacked,name)), fs.readFileSync(path.join(dir,name)));
    fs.unlinkSync(path.join(dir, android));
    assert.throws(() => compactAssets('v1.2.3',dir,out), /ENOENT/);
    fs.writeFileSync(path.join(dir, android), 'changed');
    assert.throws(() => compactAssets('v1.2.3',dir,out), /files changed/);
    fs.writeFileSync(path.join(dir, android), android);
    fs.writeFileSync(path.join(dir, inputs[2]), 'changed');
    assert.throws(() => compactAssets('v1.2.3',dir,out), /files changed/);
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
});

test('missing evidence leaves an uploaded draft even for a stable tag', async () => {
  const {options, calls} = fixture();
  options.pending = ['ruleSnapshots'];
  const release = await createRelease(options);
  assert.equal(release.draft, true);
  assert.ok(release.body.includes(`<!-- bluewing-release:${sha} -->`));
  assert.match(release.body, /ruleSnapshots/);
  assert.deepEqual(calls, ['draft', ...options.assets]);
});

test('a local Windows installer holds the entire release for verified replacement', async () => {
  const {options, calls} = fixture();
  const notes = {windowsInstaller: 'local', 优化: ['切换更顺畅']};
  const result = await createRelease({...options, notes});
  assert.equal(result.draft, true);
  assert.match(result.body, /等待本机 Windows 安装包/);
  assert.match(result.body, /切换更顺畅/);
  assert.deepEqual(calls, ['draft', ...options.assets]);
  assert.equal(releaseBody(notes), '**🚀 优化**\n\n- 切换更顺畅');
  await assert.rejects(createRelease({...options, notes: {windowsInstaller: 'typo'}}), /Unknown Windows/);
  assert.deepEqual(calls, ['draft', ...options.assets]);
});

test('complete evidence allows publish only after upload, with RC marked as prerelease', async () => {
  for (const tag of ['v1.2.3', 'v1.2.3-rc.1']) {
    const {options, calls} = fixture();
    const result = await createRelease({...options, tag});
    assert.equal(result.name, tag);
    assert.equal(result.prerelease, tag.includes('-'));
    assert.doesNotMatch(result.body, /<!--|待审核|https?:/);
    assert.deepEqual(calls, ['draft', ...options.assets, 'publish']);
  }
});

test('digest mismatch or a moved tag cannot publish', async () => {
  const {options, calls} = fixture();
  options.api.uploadReleaseAsset = async () => ({data: {state: 'uploaded', digest: 'wrong'}});
  await assert.rejects(createRelease(options));
  assert.deepEqual(calls, ['draft']);
  const moved = fixture();
  let n = 0;
  moved.options.api.getCommit = async () => ({data: {sha: ++n === 1 ? sha : 'moved'}});
  await assert.rejects(createRelease(moved.options), /tested commit/);
  assert.ok(!moved.calls.includes('publish'));
});

test('a rebuilt tag stages verified attachments separately without republishing', async () => {
  const {options, calls} = fixture();
  const live = {id: 42, draft: false, immutable: false, target_commitish: 'a'.repeat(40)};
  const stagedTag = 'staging-v1.2.3-' + sha.slice(0, 12);
  const refs = [];
  let staged;
  options.find = async tag => {
    assert.ok(tag === options.tag || tag === stagedTag);
    return tag === options.tag ? live : staged;
  };
  options.api.getCommit = async ({ref}) => {
    refs.push(ref);
    return {data: {sha}};
  };
  staged = await createRelease(options);
  assert.equal(staged.tag_name, stagedTag);
  assert.equal(staged.target_commitish, sha);
  assert.equal(staged.draft, true);
  assert.deepEqual(calls, ['draft', ...options.assets]);
  assert.deepEqual(refs, ['refs/tags/v1.2.3', 'refs/tags/v1.2.3']);
  staged.assets = [{name: 'setup.exe', state: 'uploaded', digest: digest('setup.exe')}];
  calls.length = 0;
  assert.equal(await createRelease(options), staged);
  assert.deepEqual(calls, ['SHA256SUMS.txt']);
  calls.length = 0;
  staged.target_commitish = live.target_commitish;
  await assert.rejects(createRelease(options), /overwrite/);
  live.immutable = true;
  await assert.rejects(createRelease(options), /overwrite/);
  live.immutable = false;
  live.target_commitish = sha;
  await assert.rejects(createRelease(options), /overwrite/);
  assert.deepEqual(calls, []);
});

test('retries leave existing releases alone and resume only the matching draft', async () => {
  const {options, calls} = fixture();
  for (const other of [{draft: false}, {draft: true, body: 'manual draft'}]) {
    await assert.rejects(createRelease({...options, find: async () => other}), /overwrite/);
  }
  assert.deepEqual(calls, []);
  const draft = await createRelease({...options, pending: ['wintun']});
  draft.assets = [{name: 'setup.exe', state: 'uploaded', digest: digest('setup.exe')}];
  calls.length = 0;
  await createRelease({...options, find: async () => draft, pending: ['wintun']});
  assert.deepEqual(calls, ['SHA256SUMS.txt']);
});
