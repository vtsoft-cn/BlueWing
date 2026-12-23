// Read vendor packages as archives. No installer, driver or VPN is started.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {createHash} = require('node:crypto');
const {execFileSync, execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {hash} = require('./rebuild-offline.cjs');
const lock = require('./release-inputs.json');
const root = path.resolve(__dirname,'..');
const cache = path.join(root,'temp/oss-sources');
const input = name => path.join(cache, name);
const run = (exe,args) => execFileSync(exe,args,{windowsHide:true, maxBuffer:128*1024*1024});
const entry = (file,member) => run('tar.exe',['-xOf',file,member]);
const text = data => data.toString('utf8').replaceAll('\r\n','\n');
function compare(file, bytes, isText = false) {
  const current = fs.readFileSync(path.join(root,file));
  assert.ok(isText ? text(bytes) === text(current) : bytes.equals(current), 'Vendor file mismatch: ' + file);
}
function checkRuntime(binaries, pins = lock.runtime) {
  const rows = binaries.filter(b => !['bin/bluewing-vpn-core.exe','bin/sing-box.exe'].includes(b.file));
  assert.deepEqual(Object.fromEntries(rows.map(b => [b.file,b.sha256])), pins,
    'Runtime changed. Review vendor inputs before updating release-inputs.json.');
}

async function fetchInputs(offline) {
  fs.mkdirSync(cache,{recursive:true});
  const queue = Object.entries(lock.inputs);
  async function next() {
    while (queue.length) {
      const [name,{url,sha256}] = queue.shift();
      assert.match(name,/^[A-Za-z0-9][A-Za-z0-9.-]*$/);
      assert.equal(new URL(url).protocol,'https:');
      const file = input(name);
      if (!fs.existsSync(file)) {
        assert.ok(!offline,'Missing cached file: ' + name);
        const tmp = file + '.' + process.pid + '.part';
        try {
          await promisify(execFile)('curl.exe',['--fail','--location','--silent','--show-error',
            '--proto','=https','--retry','2','--connect-timeout','20','--max-time','300','--output',tmp,url],{windowsHide:true});
          assert.equal(hash(tmp),sha256,'Download mismatch: ' + name);
          fs.renameSync(tmp,file);
        } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
      }
      assert.equal(hash(file),sha256,'Cached input mismatch: ' + name);
    }
  }
  await Promise.all(Array.from({length:4},next));
}

function signature(file,subject) {
  const command = '$s=Get-AuthenticodeSignature -LiteralPath $env:BW_VERIFY_FILE; ' +
    'if ($s.Status -ne "Valid") { throw $s.Status }; $s.SignerCertificate.Subject';
  const signer = execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],
    {encoding:'utf8',windowsHide:true, env:{...process.env,BW_VERIFY_FILE:file}}).trim();
  assert.ok(signer.includes(subject),'Unexpected signer for ' + path.basename(file));
  return subject;
}

function verifyWintun(header, consumers) {
  const permitted = new Set(Array.from(header.matchAll(/\bWINTUN_([A-Z_]+)_FUNC\b/g),
    m => 'WINTUN' + m[1].replaceAll('_','')));
  const result = {};
  for (const [name, methods] of Object.entries(consumers)) {
    const names = [...new Set(methods)].sort();
    assert.ok(names.length, 'Missing Wintun bindings: ' + name);
    for (const method of names) assert.ok(permitted.has(method.toUpperCase()), 'Unknown Wintun API: ' + method);
    result[name] = names;
  }
  return result;
}

function verifyWindows(scratch, getModule) {
  const sevenZip = path.join(process.env.ProgramFiles,'7-Zip','7z.exe');
  const extract = (file,dir,names) => run(sevenZip,['x','-y','-o'+dir,file,...names]);
  const ov = path.join(scratch,'openvpn');
  const files = {'bin.openvpn.exe':'openvpn.exe','libcrypto_3_x64.dll':'libcrypto-3-x64.dll',
    'libssl_3_x64.dll':'libssl-3-x64.dll','libpkcs11_helper_1.dll':'libpkcs11-helper-1.dll',
    'openssl.exe':'openssl.exe','vcruntime140.dll':'vcruntime140.dll','license.txt':'license.txt'};
  const msiSigner = signature(input('openvpn.msi'),'CN=OpenVPN Inc.');
  extract(input('openvpn.msi'),ov,Object.keys(files));
  for (const [from,to] of Object.entries(files)) compare('bin/vpn/openvpn/'+to,fs.readFileSync(path.join(ov,from)),to.endsWith('.txt'));
  const runtimeSigner=signature(path.join(ov,'vcruntime140.dll'),'CN=Microsoft Corporation');
  // SHA-512 expectations come directly from the two pinned upstream build trees.
  for (const [port,archive] of Object.entries({lz4:'lz4.tar.gz',lzo:'lzo.tar.gz',openssl:'openssl-ref.tar.gz','pkcs11-helper':'pkcs11.tar.bz2'})) {
    const custom = port === 'pkcs11-helper';
    const recipe = entry(input(custom?'ov-source.zip':'ov-vcpkg.zip'),
      (custom?'*/contrib/vcpkg-ports/':'*/ports/')+port+'/portfile.cmake');
    const expected = text(recipe).match(/\bSHA512\s+([a-f0-9]{128})/i)?.[1];
    assert.equal(createHash('sha512').update(fs.readFileSync(input(archive))).digest('hex'), expected,port);
  }

  const oc = path.join(scratch,'openconnect');
  const nsis = path.join(scratch,'openconnect-installer.exe');
  fs.writeFileSync(nsis,entry(input('oc-44.rpm'),'*/bin/openconnect-installer-*.exe'));
  const ocFiles = fs.readdirSync(path.join(root,'bin/vpn/openconnect')).filter(x => /\.(dll|exe|js)$/i.test(x));
  extract(nsis,oc,ocFiles);
  for (const file of ocFiles) compare('bin/vpn/openconnect/'+file,fs.readFileSync(path.join(oc,file)),file.endsWith('.js'));
  const tar = path.join(scratch,'openconnect.tar.gz');
  fs.writeFileSync(tar,entry(input('oc-44-src.rpm'),'openconnect-70d1e79.tar.gz'));
  compare('LICENSES/upstream/OpenConnect-LGPL-2.1.txt',entry(tar,'*/COPYING.LGPL'),true);
  const log = zlib.gunzipSync(fs.readFileSync(input('oc-builder-live.log.gz'))).toString();
  const packages = {};
  for (const [,pkg,version] of log.matchAll(/^ (mingw64-[\w+-]+)\s+(?:noarch|x86_64)\s+\d+:([\w.-]+)/gm)) {
    packages[pkg] = version;
  }
  for (const [pkg,v] of Object.entries(lock.fedora)) assert.equal(packages['mingw64-'+pkg],v,pkg);

  const dll = entry(input('wintun.zip'),'wintun/bin/amd64/wintun.dll');
  for (const f of ['bin/wintun.dll','bin/vpn/openconnect/wintun.dll']) compare(f,dll);
  compare('LICENSES/upstream/Wintun-prebuilt.txt',entry(input('wintun.zip'),'wintun/LICENSE.txt'),true);
  const wtSigner = signature(path.join(root,'bin/wintun.dll'),'WireGuard LLC');
  const c = text(entry(tar,'*/wintun.c'));
  const wrapper = getModule('golang.zx2c4.com/wintun');
  const bindings = text(entry(wrapper,'*/*.go'));
  const calls = verifyWintun(text(entry(input('wintun.zip'),'wintun/include/wintun.h')), {
    openconnect: Array.from(c.matchAll(/Resolve\((Wintun\w+)\)/g),x=>x[1]),
    go: Array.from(bindings.matchAll(/(?:modwintun|dll)\.NewProc\("(\w+)"\)/g),x=>x[1]),
  });
  return {wintun:{signer:wtSigner,calls},openvpn:{signer:msiSigner,runtimeSigner,files},openconnect:{files:ocFiles,versions:lock.fedora}};
}

function rules(dir) {
  const exe = path.join(root,'bin/sing-box.exe');
  assert.equal(hash(exe),require('../bin/routing-core-manifest.json').sha256);
  fs.mkdirSync(dir);
  const counts = JSON.parse(run('python.exe',[path.join(__dirname,'rebuild-rules.py'),cache,dir]));
  assert.deepEqual(Object.keys(lock.rules).sort(),Object.keys(lock.runtime).filter(f => f.endsWith('.srs')).sort());
  for (const [file,pin] of Object.entries(lock.rules)) {
    const bytes = fs.readFileSync(path.join(root,file));
    const id = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    assert.equal(id,pin.matchingUpstreamBlob,file);
    const source = path.join(dir,path.basename(file,'.srs')+'.json');
    const roundtrip = source + '.srs';
    assert.ok(counts[path.basename(file,'.srs')] > 0,'Missing rule source: '+file);
    assert.equal(hash(source),pin.jsonSha256,'Reconstructed input changed: ' + file);
    run(exe,['rule-set','compile','-o',roundtrip,source]);
    compare(file,fs.readFileSync(roundtrip));
    fs.unlinkSync(roundtrip);
  }
  return counts;
}

function verifyCronet(getModule) {
  const file = getModule('github.com/sagernet/cronet-go/lib/windows_amd64');
  compare('bin/libcronet.dll',entry(file,'*/libcronet.dll'));
  const chromium = text(entry(input('naive.zip'),'*/CHROMIUM_VERSION')).trim();
  assert.ok(text(entry(file,'*/libcronet.go')).includes('Version = "'+chromium+'"'));
  const parts = text(entry(input('naive.zip'),'*/src/chrome/VERSION')).match(/\d+/g);
  assert.equal(parts.join('.'),chromium);
  return {chromium, module: path.basename(file)};
}

function packComponents(out, goSources, offline = false) {
  const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bw-components-'));
  try {
    const stage = path.join(scratch,'source');
    fs.mkdirSync(stage);
    const getModule = name => {
      const found = goSources.modules.filter(m => m.key.startsWith(name+'@'));
      assert.equal(found.length,1,'Review module selection: '+name);
      const module = found[0];
      const dest = path.join(scratch,path.basename(module.path));
      fs.writeFileSync(dest,entry(path.join(out,'go-dependency-sources.zip'),'./'+module.path));
      assert.equal(hash(dest),module.sha256);
      return dest;
    };
    const windows = verifyWindows(scratch,getModule);
    const cronet = verifyCronet(getModule);
    const ruleCounts=rules(path.join(stage,'rules'));
    const excluded = new Set(['wintun.zip','openvpn.msi','oc-44.rpm','oc-builder-live.log.gz','protobuf-arena','geo-ChinaMax.txt']);
    const sources = new Map();
    for (const [name,{group,sha256}] of Object.entries(lock.inputs)) {
      // Installer downloads and raw build logs are verification inputs only.
      if (excluded.has(name) || sources.has(sha256)) continue;
      const member = group+'/'+name;
      fs.mkdirSync(path.join(stage,group),{recursive:true});
      fs.copyFileSync(input(name),path.join(stage,member));
      sources.set(sha256,member);
    }
    fs.writeFileSync(path.join(stage,'wintun.h'),entry(input('wintun.zip'),'wintun/include/wintun.h'));
    fs.copyFileSync(path.join(root,'LICENSES/upstream/Wintun-prebuilt.txt'),path.join(stage,'Wintun-prebuilt.txt'));
    fs.copyFileSync(path.join(__dirname,'release-inputs.json'),path.join(stage,'release-inputs.json'));
    for (const name of ['rebuild-rules.py','rule-selection.json']) {
      fs.copyFileSync(path.join(__dirname,name),path.join(stage,name));
    }
    fs.copyFileSync(path.join(root,'docs/review/component-sources.md'),path.join(stage,'README.md'));
    const vendor=require('./release-vendor-evidence.cjs').supplement(stage,scratch,offline);
    const archive = path.join(out,'third-party-sources.zip');
    run('tar.exe',['-a','-cf',archive,'-C',stage,'.']);
    const report = {schemaVersion:1, inputs:hash(path.join(stage,'release-inputs.json')),
      ...windows, cronet, vendor, ruleCounts, rules:lock.rules, archived:Object.fromEntries(sources),
      go:{modules:goSources.modules.length,identicalRebuilds:goSources.cores.map(c => ({name:c.name,sha256:c.sha256}))},
      sha256:{'third-party-sources.zip':hash(archive),'go-dependency-sources.zip':hash(path.join(out,'go-dependency-sources.zip'))}};
    fs.writeFileSync(path.join(out,'component-evidence.json'),JSON.stringify(report,null,2)+'\n');
    console.log('Verified vendor packages and rule sets. Archived',sources.size,'distinct upstream sources.');
  } finally { fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3}); }
}

async function prepare(offline) {
  const out = path.join(root,'release-evidence');
  const binaries = require('../LICENSES/inventory.json').binaries;
  checkRuntime(binaries);
  for (const file of binaries) assert.equal(hash(path.join(root,file.file)),file.sha256,file.file);
  const reference=input('geo-ChinaMax.txt');
  const transient=!offline && !fs.existsSync(reference);
  try {
    await fetchInputs(offline);
    const goSources = require('./release-go-sources.cjs').pack(out);
    packComponents(out,goSources,offline);
  } finally {
    if (transient && fs.existsSync(reference) && hash(reference)===lock.inputs['geo-ChinaMax.txt'].sha256)
      fs.unlinkSync(reference);
  }
}

if (require.main === module) prepare(process.argv.includes('--offline')).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = {checkRuntime,fetchInputs,verifyWintun,verifyWindows,verifyCronet,rules,packComponents};
