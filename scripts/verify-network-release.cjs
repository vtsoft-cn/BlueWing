const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), os = require('node:os'), { spawnSync } = require('node:child_process');
const asar = require('@electron/asar');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const root = path.resolve(__dirname, '..');
const release = path.resolve(root, process.argv[2] || 'release');
const resources = path.join(release, 'win-unpacked', 'resources');
// BlueWing checks GitHub Releases itself. A builder-inferred updater config
// would make the payload depend on whether the checkout includes .git.
assert.ok(!fs.existsSync(path.join(resources, 'app-update.yml')), 'Unexpected electron-updater configuration');
let count = 0;
function verifyDist(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) verifyDist(file);
    else { assert.deepEqual(asar.extractFile(path.join(resources, 'app.asar'), path.relative(root, file)), fs.readFileSync(file), file); count++; }
  }
}
verifyDist(path.join(root, 'dist'));
// The archive may contain files left by older builds, even when all current files match.
for (const entry of asar.listPackage(path.join(resources, 'app.asar'))) {
  const name = entry.replaceAll('\\', '/').replace(/^\//, '');
  if (!name.startsWith('dist/')) continue;
  assert.ok(fs.existsSync(path.join(root, name)), 'Unexpected archived file: ' + name);
  if (/^dist\/(main|preload|types|utils)\/.*\.js$/.test(name)) {
    const source = path.join(root, 'src', name.slice(5, -3) + '.ts');
    assert.ok(fs.existsSync(source), 'Archived module has no source: ' + name);
  }
}
const verified = [];
for (const [kind, binary, source] of [['vpn', 'bluewing-vpn-core.exe', 'vpn'], ['routing', 'sing-box.exe', 'routing']]) {
  const manifestFile = `${kind}-core-manifest.json`, archive = `${kind}-core-sources.zip`;
  for (const file of [binary, manifestFile, archive]) assert.deepEqual(fs.readFileSync(path.join(resources, 'bin', file)), fs.readFileSync(path.join(root, 'bin', file)), file);
  const manifest = JSON.parse(fs.readFileSync(path.join(resources, 'bin', manifestFile)));
  assert.equal(hash(fs.readFileSync(path.join(resources, 'bin', binary))), manifest.sha256);
  assert.equal(hash(fs.readFileSync(path.join(resources, 'bin', archive))), manifest.sourceArchiveSha256);
  const sources = require('./core-source-hash.cjs')(path.join(root, 'native', source));
  assert.equal(sources.hash, manifest.sourceSha256, kind + ' source drift');
  verified.push({ kind, revision: manifest.revision, sourceFiles: sources.count, binarySHA256: manifest.sha256 });
}
for (const file of ['LICENSE', 'COPYRIGHT.md', 'src/LICENSE-MIT', 'src/README.md', 'PRIVACY.md', 'THIRD_PARTY_NOTICES.md']) {
  assert.deepEqual(fs.readFileSync(path.join(resources, file)), fs.readFileSync(path.join(root, file)), file);
}
let licenseFiles = 0;
function verifyLicenses(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) verifyLicenses(file);
    else { assert.deepEqual(fs.readFileSync(path.join(resources, path.relative(root, file))), fs.readFileSync(file), file); licenseFiles++; }
  }
}
verifyLicenses(path.join(root, 'LICENSES'));
require('./release-components.cjs').checkDistribution(path.join(resources, 'bin'));
if (process.env.GITHUB_REF_TYPE === 'tag' || process.argv.includes('--require-notices')) {
  const notices = fs.readFileSync(path.join(resources,'LICENSES/COMPONENT-NOTICES.txt'));
  assert.equal(hash(notices),require('../release-evidence/component-evidence.json').vendor.noticesSha256);
}
for (const {file, sha256} of require('../LICENSES/inventory.json').binaries) {
  assert.equal(hash(fs.readFileSync(path.join(resources, file))), sha256, file);
}
const packaged = JSON.parse(asar.extractFile(path.join(resources, 'app.asar'), 'package.json').toString());
assert.equal(packaged.license, 'AGPL-3.0-only');
assert.equal(packaged.version, require('../package.json').version, 'packaged application version');
assert.ok(fs.statSync(path.join(resources, '..', 'LICENSE.electron.txt')).size > 100);
assert.ok(fs.statSync(path.join(resources, '..', 'LICENSES.chromium.html')).size > 1000);
// Exercise the shipped release entry point without reading/modifying real proxy settings.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-release-contract-'));
try {
  const helper = path.join(resources, 'bin', 'bluewing-vpn-core.exe');
  const absent = spawnSync(helper, ['--release-network', path.join(tmp, 'absent.json')], { windowsHide: true, timeout: 5000 });
  assert.equal(absent.status, 0);
  fs.writeFileSync(path.join(tmp, 'invalid.json'), 'broken');
  const invalid = spawnSync(helper, ['--release-network', path.join(tmp, 'invalid.json')], { windowsHide: true, timeout: 5000 });
  assert.equal(invalid.status, 1);
  assert.equal(fs.readFileSync(path.join(tmp, 'invalid.json'), 'utf8'), 'broken');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
const installer = path.join(release, process.argv[3] || 'BlueWingConnect-Setup.exe');
assert.ok(fs.statSync(installer).size > 20e6);

async function digest(file) {
  const sum = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) sum.update(chunk);
  return sum.digest('hex');
}

function payloadFiles(dir) {
  return fs.readdirSync(dir, {recursive:true, withFileTypes:true}).filter(entry => {
    assert.ok(entry.isDirectory() || entry.isFile(), 'Unexpected link in Windows payload: ' + entry.name);
    return entry.isFile();
  }).map(entry => path.relative(dir, path.join(entry.parentPath, entry.name))).sort();
}

// Inspect the actual embedded archive without running the installer. Use the
// same 7za that the pinned electron-builder used to create this NSIS package.
async function verifyInstaller() {
  const sevenZip = await require('app-builder-lib/out/toolsets/7zip').getPath7za();
  const unpacked = path.join(release, 'win-unpacked');
  const files = payloadFiles(unpacked);
  assert.ok(files.includes('BlueWing Connect.exe'), 'Missing desktop executable');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-payload-'));
  try {
    const result = spawnSync(sevenZip, ['x', '-bd', '-bb0', installer, '-o' + scratch],
      {windowsHide:true, timeout:180000, encoding:'utf8'});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(payloadFiles(scratch), files, 'Installer files differ from win-unpacked');
    for (const name of files) {
      assert.equal(await digest(path.join(scratch, name)), await digest(path.join(unpacked, name)),
        'Changed file inside NSIS installer: ' + name);
    }
  } finally {
    fs.rmSync(scratch, {recursive:true, force:true, maxRetries:3});
  }
  console.log(JSON.stringify({result:'PASS', distFiles:count, licenseFiles, payloadFiles:files.length,
    cores:verified, installer, installerBytes:fs.statSync(installer).size, installerSHA256:await digest(installer)}, null, 2));
}
verifyInstaller().catch(error => { console.error(error); process.exitCode = 1; });
