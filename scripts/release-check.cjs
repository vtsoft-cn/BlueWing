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
const pending = require('./release-materials.cjs').pendingMaterials(materials);
if (process.argv.includes('--github')) {
  // A missing rule bundle would have skipped the full runtime tests.
  assert.ok(read('bin/rules/geosite-cn.srs').length, 'Cannot release a source-only build');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `ready=${pending.length === 0}\n`);
  if (pending.length) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `## 仅上传 Release 草稿\n\n公开发行还缺 ${pending.length} 项材料。请参考 PUBLIC_RELEASE_CHECKLIST.md。\n\n`
      + pending.map(key => `- \`${key}\`\n`).join(''));
  }
}
console.log(JSON.stringify({technicalChecks:'PASS',cores,publicBinaryReleaseReady:pending.length===0,pending,sourceSnapshotCommand:'npm run public:source'},null,2));
if(process.argv.includes('--public')&&pending.length){console.error('Public binary distribution blocked: missing reviewed release evidence.');process.exitCode=1;}
