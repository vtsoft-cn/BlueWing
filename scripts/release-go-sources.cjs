const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {hash, rebuild} = require('./rebuild-offline.cjs');

const root = path.resolve(__dirname, '..');
const bin = path.join(root, 'bin');
const tools = path.join(root, 'work', 'corporate-vpn-tools');
const pinned = 'go1.26.12';
const read = file => JSON.parse(fs.readFileSync(file));

function moduleKey(mod) {
  const actual = mod.Replace || mod;
  if (actual.Path.startsWith('./third_party/')) {
    assert.match(actual.Path, /^\.\/third_party\/[\w-]+$/);
    return actual.Path;
  }
  assert.match(actual.Path, /^[\w.-]+(?:\/[\w.~+-]+)+$/);
  assert.ok(actual.Path.split('/').every(s => s !== '.' && s !== '..'));
  assert.match(actual.Version, /^v[\w.+-]+$/);
  assert.match(actual.Sum, /^h1:[A-Za-z0-9+/]{43}=$/);
  return actual.Path + '@' + actual.Version;
}

function goEnvironment() {
  const local = path.join(tools, 'toolchain/go/bin/go.exe');
  const tool = process.env.GO_BINARY || (fs.existsSync(local) ? local : 'go');
  const env = {...process.env, GOTOOLCHAIN:pinned, GOPATH:process.env.GOPATH || path.join(tools, 'gopath')};
  const info = JSON.parse(execFileSync(tool, ['env','-json','GOROOT','GOMODCACHE','GOVERSION'], {env,windowsHide:true}));
  assert.equal(info.GOVERSION, pinned);
  const cache = path.join(process.env.ROUTING_BUILD_CACHE || tools, 'gopath/pkg/mod');
  return {go:path.join(info.GOROOT, 'bin/go.exe'), caches:[info.GOMODCACHE,cache]};
}

function collect(dir) {
  const {go, caches} = goEnvironment();
  const inventory = read(path.join(root, 'LICENSES/inventory.json'));
  const modules = new Map();
  const licenses = new Map();
  const cores = [];
  function copyLicenses(paths, key) {
    assert.ok(paths?.length, 'Missing license: ' + key);
    return paths.map(file => {
      assert.match(file, /^LICENSES\/(go|runtime)\/[\w.-]+\/[\w.-]+$/);
      const source = path.join(root, file);
      const digest = hash(source);
      if (!licenses.has(digest)) {
        const dest = 'licenses/' + digest + '.txt';
        fs.copyFileSync(source, path.join(dir, dest));
        licenses.set(digest, dest);
      }
      return {file, copy:licenses.get(digest)};
    });
  }
  fs.mkdirSync(path.join(dir, 'licenses'));
  for (const [name, exe, target] of [['vpn','bluewing-vpn-core.exe','./cmd/bluewing-vpn-core'],['routing','sing-box.exe','./cmd/sing-box']]) {
    const manifest = read(path.join(bin, name + '-core-manifest.json'));
    const file = path.join(bin, exe);
    assert.equal(hash(file), manifest.sha256);
    const build = JSON.parse(execFileSync(go, ['version','-m','-json',file], {windowsHide:true}));
    assert.equal(build.GoVersion, pinned);
    const settings = Object.fromEntries(build.Settings.map(x => [x.Key,x.Value]));
    assert.equal(settings.GOOS + '/' + settings.GOARCH, 'windows/amd64');
    assert.equal(settings.CGO_ENABLED, '0', name + ' must match the Windows x64 build without CGO');
    const core = {name, target, sha256:manifest.sha256, sourceArchiveSha256:manifest.sourceArchiveSha256,
      cgo:settings.CGO_ENABLED, tags:manifest.tags,
      ldflags:'-s -w -H=windowsgui' + (name === 'routing'
        ? ' -checklinkname=0 -X github.com/sagernet/sing-box/constant.Version=' + manifest.revision + ' -X runtime.godebugDefault=multipathtcp=0,tlssha1=1' : ''),
      dependencies:[]};
    for (const mod of build.Deps) {
      const key = moduleKey(mod);
      const actual = mod.Replace || mod;
      const item = inventory.go.find(m => m.name === mod.Path && m.version === mod.Version && m.cores.includes(name));
      assert.ok(item, 'Missing from inventory: ' + mod.Path);
      const dep = {name:mod.Path, version:mod.Version, source:key};
      core.dependencies.push(dep);
      if (key.startsWith('./')) {
        assert.equal(item.replace?.name, key);
        dep.licenses = copyLicenses(item.licenseFiles, key);
        continue; // Source already shipped in this core's own archive.
      }
      if (modules.has(key)) {
        assert.equal(modules.get(key).sum, actual.Sum, key);
        continue;
      }
      // Go uses !lowercase for uppercase characters in its module proxy paths.
      const relative = (actual.Path + '/@v/' + actual.Version).replace(/[A-Z]/g,c => '!' + c.toLowerCase());
      const src = caches.map(c => path.join(c,'cache/download',relative)).find(p => fs.existsSync(p + '.zip'));
      assert.ok(src, 'Missing Go build cache: ' + key);
      const dest = path.join(dir,'proxy',relative);
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      assert.equal(fs.readFileSync(src + '.ziphash','utf8').trim(), actual.Sum, key);
      for (const ext of ['.zip','.mod']) fs.copyFileSync(src + ext, dest + ext);
      const {Version, Time} = read(src + '.info');
      assert.equal(Version, actual.Version);
      fs.writeFileSync(dest + '.info', JSON.stringify({Version, Time}));
      modules.set(key, {key, sum:actual.Sum, path:'proxy/' + relative + '.zip',
        sha256:hash(dest + '.zip'), licenses:copyLicenses(item.licenseFiles, key)});
    }
    cores.push(core);
  }
  const report = {toolchain:pinned, runtime:copyLicenses(inventory.goRuntimeLicenses, pinned),
    cores, modules:[...modules.values()].sort((a,b) => a.key.localeCompare(b.key))};
  fs.copyFileSync(path.join(__dirname, 'rebuild-offline.cjs'), path.join(dir, 'rebuild-offline.cjs'));
  fs.writeFileSync(path.join(dir,'go-sources.json'), JSON.stringify(report,null,2) + '\n');
  console.log('External module versions:', modules.size, 'Distinct license files:', licenses.size);
  return go;
}

function pack(out) {
  fs.mkdirSync(out, {recursive:true});
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-go-'));
  try {
    const dir = path.join(tmp,'sources');
    fs.mkdirSync(dir);
    const go = collect(dir);
    const zip = path.join(out,'go-dependency-sources.zip');
    execFileSync('tar.exe', ['-a','-cf',zip,'-C',dir,'.'], {windowsHide:true});
    const verify = path.join(tmp,'verify');
    fs.mkdirSync(verify);
    execFileSync('tar.exe', ['-xf',zip,'-C',verify], {windowsHide:true});
    rebuild(verify, bin, go, tmp);
    return read(path.join(verify, 'go-sources.json'));
  } finally { fs.rmSync(tmp, {recursive:true, force:true, maxRetries:3}); }
}

if (require.main === module) pack(path.join(root, 'release-evidence'));
module.exports = {moduleKey, pack, goEnvironment};
