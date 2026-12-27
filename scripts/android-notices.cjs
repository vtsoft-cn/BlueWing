// Audit the actual JNI binaries. Reuse the desktop source archive for shared
// modules and include every remaining module in the Android supplement.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {moduleKey} = require('./release-go-sources.cjs');
const root = path.resolve(__dirname, '..');
const run = (exe, args) => execFileSync(exe, args, {cwd:root, windowsHide:true, maxBuffer:128*1024*1024});
const digest = data => createHash('sha256').update(data).digest('hex');
const local = new Map([
  ['github.com/mythologyli/zju-connect', 'native/vpn'],
  ['github.com/sagernet/sing-box', 'native/routing'],
  ['github.com/sagernet/gvisor', 'native/routing/third_party/gvisor'],
  ['github.com/sagernet/wireguard-go', 'native/routing/third_party/wireguard-go'],
]);
const sourceArchive = 'release-evidence/go-dependency-sources.zip';

function inspect(aar, work) {
  const modules = new Map();
  const libraries = [];
  for (const [abi, arch] of [['arm64-v8a','arm64'], ['x86_64','amd64']]) {
    const lib = path.join(work, abi + '.so');
    const bytes = run('tar.exe', ['-xOf', aar, 'jni/' + abi + '/libgojni.so']);
    fs.writeFileSync(lib, bytes);
    const info = JSON.parse(run('go', ['version', '-m', '-json', lib]));
    const settings = Object.fromEntries(info.Settings.map(x=>[x.Key,x.Value]));
    assert.equal(info.GoVersion,'go1.26.12');
    assert.equal(settings.GOOS + '/' + settings.GOARCH, 'android/' + arch);
    const dependencies = [];
    for (const mod of info.Deps) {
      const actual = mod.Replace || mod;
      if (local.has(mod.Path)) {
        assert.ok(mod.Replace && !actual.Sum && (!actual.Version || actual.Version === '(devel)'), mod.Path);
        dependencies.push(local.get(mod.Path));
        continue;
      }
      const key = moduleKey(mod);
      assert.ok(!key.startsWith('./'),key);
      if (modules.has(key)) assert.equal(modules.get(key).Sum, actual.Sum);
      modules.set(key, actual);
      dependencies.push(key);
    }
    for (const dir of local.values()) assert.ok(dependencies.includes(dir), 'Missing Android core ' + dir);
    libraries.push({abi, sha256:digest(bytes), dependencies:dependencies.sort()});
  }
  return {modules, libraries};
}

function prepare(work, verifySources) {
  const aar = 'android/app/libs/bluewing-mobile.aar';
  const {modules, libraries} = inspect(aar,work);
  const dir = path.join(work,'sources');
  fs.mkdirSync(dir);
  const desktop = new Map();
  if (verifySources) {
    const report = JSON.parse(run('tar.exe',['-xOf',sourceArchive,'./go-sources.json']));
    for (const item of report.modules) desktop.set(item.key,item);
  }
  const cache = run('go',['env','GOMODCACHE']).toString().trim();
  const credits = new Map();
  const report = {go:'go1.26.12', libraries, modules:[]};
  const notice = (label, file) => {
    const text = fs.readFileSync(path.resolve(root,file),'utf8').trim();
    assert.ok(text, 'Empty license for ' + label);
    if (!credits.has(text)) credits.set(text, new Set());
    credits.get(text).add(label);
  };
  notice('BlueWing Connect','LICENSE');
  notice('Lucide / Feather','LICENSES/npm/lucide-react_0.475.0/LICENSE');
  notice('ZXing Core 3.5.3 · Copyright ZXing authors · https://github.com/zxing/zxing','LICENSES/upstream/zxing-core.txt');
  notice('SoftEther VPN','native/vpn/client/softether/LICENSE-MIT');
  notice('Domestic domains · v2fly/domain-list-community','LICENSES/upstream/v2fly-domain-list-community.txt');
  notice('Domestic IP addresses · gaoyifan/china-operator-ip','LICENSES/upstream/china-operator-ip.txt');
  for (const [label,dirName] of local) notice(label,dirName+'/LICENSE');
  for (const license of require('../LICENSES/inventory.json').goRuntimeLicenses) notice(report.go,license);
  for (const [key, dep] of [...modules].sort(([a],[b])=>a.localeCompare(b))) {
    const escaped = name => name.replace(/[A-Z]/g,c=>'!'+c.toLowerCase());
    const src = path.join(cache,escaped(key));
    const names = fs.readdirSync(src).filter(n=>/^(license|licence|notice|copying|patents)([.-]|$)/i.test(n) &&
      fs.statSync(path.join(src,n)).isFile());
    assert.ok(names.length,'No license for ' + key);
    for (const name of names) notice(key,path.join(src,name));
    const previous = desktop.get(key);
    if (previous) {
      assert.equal(previous.sum,dep.Sum,key);
      report.modules.push({key, sum:dep.Sum, source:'go-dependency-sources.zip',path:previous.path});
      continue;
    }
    const relative = escaped(dep.Path + '/@v/' + dep.Version);
    const cached = path.join(cache,'cache/download',relative);
    assert.equal(fs.readFileSync(cached+'.ziphash','utf8').trim(),dep.Sum,key);
    const dest = path.join(dir,'proxy',relative);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    for (const ext of ['.zip','.mod','.info']) fs.copyFileSync(cached+ext,dest+ext);
    report.modules.push({key,sum:dep.Sum,source:'android-go-sources.zip',path:'proxy/'+relative+'.zip',
      sha256:digest(fs.readFileSync(dest+'.zip'))});
  }
  const notices = 'BlueWing Connect · Android\nhttps://github.com/vtsoft-cn/BlueWing\n' +
    'Natural Earth 1:110m land data (public domain)\n\n' +
    [...credits].map(([text,names])=>[...names].join('\n')+'\n\n'+text).join('\n\n----------------------------------------\n\n')+'\n';
  const output = path.join(root,'android/app/build/generated/androidNotices');
  fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'THIRD_PARTY_NOTICES.txt'),notices);
  fs.writeFileSync(path.join(dir,'THIRD_PARTY_NOTICES.txt'),notices);
  fs.writeFileSync(path.join(dir,'android-go.json'),JSON.stringify(report,null,2)+'\n');
  fs.mkdirSync(path.join(root,'release-evidence'),{recursive:true});
  run('tar.exe',['-a','-cf','release-evidence/android-go-sources.zip','-C',dir,'.']);
  console.log('Android libraries:',libraries.length,'Go modules:',modules.size,'Android-only sources:',
    report.modules.filter(m=>m.source==='android-go-sources.zip').length,'distinct notices:',credits.size);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(),'bw-android-notices-'));
try { prepare(work, process.argv.includes('--verify-sources')); }
finally { fs.rmSync(work, {recursive:true,force:true,maxRetries:3}); }
