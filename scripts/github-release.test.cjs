const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createRelease, filesFor, versionFromTag } = require('./github-release.cjs');
const { pendingMaterials } = require('./release-materials.cjs');
const { checkRuntime, verifyWintun } = require('./release-components.cjs');
const { moduleKey } = require('./release-go-sources.cjs');
const { reportingStatus } = require('./release-materials.cjs');
const { credits, checkFedoraSources } = require('./release-vendor-evidence.cjs');
const { valid, stateOK, protocols, checks } = require('./vpn-acceptance.cjs');

test('OpenVPN is retired, including unpacked files left by a previous build', () => {
  const fs = require('node:fs'), path = require('node:path');
  const {checkDistribution} = require('./release-components.cjs');
  assert.deepEqual(protocols,['ras','openconnect']);
  assert.ok(!Object.values(require('./release-inputs.json').inputs).some(x=>x.group==='openvpnAndLibraries'));
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bw-bin-'));
  try {
    const sub=path.join(dir,'vpn');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub,'openconnect.exe'),'fixture');
    checkDistribution(dir);
    for(const name of ['OpenVPN.exe','vcruntime140.DLL']) {
      const file=path.join(sub,name);
      fs.writeFileSync(file,'fixture');
      assert.throws(()=>checkDistribution(dir),/legacy OpenVPN/);
      fs.unlinkSync(file);
    }
    fs.mkdirSync(path.join(sub,'openvpn'));
    assert.throws(()=>checkDistribution(dir),/legacy OpenVPN/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('a public reporting endpoint can satisfy only the reporting requirement', () => {
  const materials = require('../PUBLIC_RELEASE_MATERIALS.json');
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

test('acceptance requires a complete, current, sanitized record with all protocols', () => {
  const sample = {schema:1,fingerprint:'test',tests:{}};
  const ok = Object.fromEntries(checks.map(k=>[k,true]));
  for (const p of protocols) sample.tests[p]={date:'2020-01-01',...ok};
  assert.ok(valid(sample,'test'));
  assert.ok(!valid(sample,'old'));
  sample.tests.ras.recovered=false;
  assert.ok(!valid(sample,'test'));
  sample.tests.ras.recovered=true;
  sample.tests.ras.username='fixture';
  assert.ok(!valid(sample,'test'));
  delete sample.tests.ras;
  assert.ok(!valid(sample,'test'));
  assert.ok(valid(sample,'test',true));
});

test('VPN observer rejects dirty baselines and incomplete restoration', () => {
  const off = {present:false,active:false,network:'A'.repeat(64)};
  const on = {present:true,active:true,network:'B'.repeat(64)};
  assert.ok(stateOK(off,on,true));
  assert.ok(stateOK(off,off,false));
  assert.ok(!stateOK(on,on,true));
  assert.ok(!stateOK(off,{...off,network:on.network},false));
  assert.ok(!stateOK(off,{...off,present:true},false));
});

test('Fedora checks all source digests and the full declared input list', () => {
  const hash = createHash('sha512').update(require('node:fs').readFileSync(__filename)).digest('hex');
  const record = 'SHA512 (sample) = '+hash;
  checkFedoraSources(record,{sample:__filename});
  assert.throws(()=>checkFedoraSources(record,{}));
  assert.throws(()=>checkFedoraSources(record,{sample:require.resolve('./release-inputs.json')}));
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
  const files = filesFor('1.2.3',sha);
  for (const file of ['component-evidence.json','third-party-sources.zip','go-dependency-sources.zip']) {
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

test('release tags produce Windows versions and predictable installer names', () => {
  for (const version of ['1.0.1', '1.0.1-rc.1', '2.0.0-beta.2', '0.1.0-alpha.1']) {
    assert.equal(versionFromTag('v' + version), version);
    assert.ok(filesFor(version, sha)[`BlueWingConnect-${version}-win-x64-fffffff-Setup.exe`]);
  }
  for (const tag of ['1.2.3', 'v1', 'v01.0.0', 'v1.0.0-rc.0', 'v2.3.65536', 'v1.2.3/a', 'v1.2.3;dir']) {
    assert.throws(() => versionFromTag(tag));
  }
});

test('missing keys, empty evidence and nonexistent paths cannot authorize publication', () => {
  const m = structuredClone(require('../PUBLIC_RELEASE_MATERIALS.json'));
  for (const group of [m.binaryRedistribution, m.releaseOperations]) {
    for (const key of Object.keys(group)) {
      group[key] = true;
      m.evidence[key] = 'PUBLIC_RELEASE_CHECKLIST.md';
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

test('missing evidence leaves an uploaded draft even for a stable tag', async () => {
  const {options, calls} = fixture();
  options.pending = ['ruleSnapshots'];
  const release = await createRelease(options);
  assert.equal(release.draft, true);
  assert.match(release.body, /ruleSnapshots/);
  assert.deepEqual(calls, ['draft', ...options.assets]);
});

test('complete evidence allows publish only after upload, with RC marked as prerelease', async () => {
  for (const tag of ['v1.2.3', 'v1.2.3-rc.1']) {
    const {options, calls} = fixture();
    const result = await createRelease({...options, tag});
    assert.equal(result.prerelease, tag.includes('-'));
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
