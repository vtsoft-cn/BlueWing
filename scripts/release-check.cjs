const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root,f));
const hash = b => createHash('sha256').update(b).digest('hex');
const pkg = JSON.parse(read('package.json'));
assert.equal(pkg.license,'AGPL-3.0-only');
for (const file of ['LICENSE', 'COPYRIGHT.md', 'src/LICENSE-MIT', 'src/README.md', 'PRIVACY.md', 'THIRD_PARTY_NOTICES.md']) {
  assert.ok(read(file).length > 100, file);
  assert.ok(pkg.build.extraResources.some(entry => entry.from === file && entry.to === file), `Missing packaged notice: ${file}`);
}
for (const file of ['SECURITY.md','LICENSES/AGPL-3.0.txt','LICENSES/GPL-3.0.txt','LICENSES/upstream/Wintun-prebuilt.txt']) assert.ok(read(file).length > 100,file);
const materials = JSON.parse(read('PUBLIC_RELEASE_MATERIALS.json'));
assert.equal(materials.maintainerRightsConfirmed,true);
const cores=[];
for (const [core,binary] of [['vpn','bluewing-vpn-core.exe'],['routing','sing-box.exe']]) {
  const manifest=JSON.parse(read(`bin/${core}-core-manifest.json`));
  assert.equal(hash(read('bin/'+binary)),manifest.sha256,`${core} binary mismatch`);
  assert.equal(hash(read(`bin/${core}-core-sources.zip`)),manifest.sourceArchiveSha256,`${core} source archive mismatch`);
  assert.ok(manifest.toolchain.includes('go1.26.12 '),`${core} Go toolchain`);
  const source = require('./core-source-hash.cjs')(path.join(root, 'native', core));
  assert.equal(source.hash, manifest.sourceSha256, core + ' source drift; rebuild core');
  cores.push({core,revision:manifest.revision});
}
const inventory=JSON.parse(read('LICENSES/inventory.json'));
for(const item of inventory.binaries)assert.equal(hash(read(item.file)),item.sha256,'Outdated inventory: '+item.file);
require('./release-components.cjs').checkDistribution(path.join(root,'bin'));
require('./release-components.cjs').checkRuntime(inventory.binaries);
const online = ['--online','--github','--public'].some(x => process.argv.includes(x));
const {pending,reporting,accepted} = require('./release-materials.cjs').review(materials,online);
if (process.argv.includes('--github')) {
  const proof=JSON.parse(read('release-evidence/component-evidence.json'));
  assert.equal(proof.inputs,hash(read('scripts/release-inputs.json')),'Upstream inputs changed');
  assert.equal(proof.vendor.noticesSha256,hash(read('LICENSES/COMPONENT-NOTICES.txt')),'Vendor notices changed');
  assert.deepEqual(Object.keys(proof.ruleCounts).sort(),Object.keys(require('./release-inputs.json').rules)
    .map(file=>path.basename(file,'.srs')).sort(),'Missing rebuilt rule set');
  for(const file of ['go-dependency-sources.zip','third-party-sources.zip']){
    assert.equal(proof.sha256[file],hash(read('release-evidence/'+file)),file);
  }
  for(const {core} of cores) {
    assert.equal(proof.go.identicalRebuilds.find(c=>c.name===core)?.sha256,
      JSON.parse(read('bin/'+core+'-core-manifest.json')).sha256,'Offline rebuild: '+core);
  }
  // A missing rule bundle would have skipped the full runtime tests.
  assert.ok(read('bin/rules/geosite-cn.srs').length, 'Cannot release a source-only build');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `ready=${pending.length === 0}\n`);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `pending=${JSON.stringify(pending)}\n`);
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `GitHub 私密报告入口 ${reporting === null ? '查询失败' : reporting ? '已开启' : '未开启'} · 传统 VPN 实测记录 ${accepted ? '通过' : '未齐'}\n\n`);
  if (pending.length) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `## 公开发行材料未齐\n\n公开发行还缺 ${pending.length} 项材料。请参考 PUBLIC_RELEASE_CHECKLIST.md。\n\n`
      + pending.map(key => `- \`${key}\`\n`).join(''));
  }
}
console.log(JSON.stringify({technicalChecks:'PASS',cores,reporting,accepted,publicBinaryReleaseReady:pending.length===0,pending,sourceSnapshotCommand:'npm run public:source'},null,2));
if(process.argv.includes('--public')&&pending.length){console.error('Public binary distribution blocked: missing reviewed release evidence.');process.exitCode=1;}
