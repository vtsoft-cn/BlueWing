// Only inspect locked inputs. No build instructions from vendor archives are executed.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const lock = require('./release-inputs.json');
const root = path.resolve(__dirname,'..');
const cache = path.join(root,'temp/oss-sources');
const input = name => path.join(cache,name);
const run = (exe,args) => execFileSync(exe,args,{windowsHide:true,maxBuffer:64*1024*1024});
const member = (archive,name) => run('tar.exe',['-xOf',archive,name]);
const list = file => run('tar.exe',['-tf',file]).toString().trim().split(/\r?\n/);
const digest = (file,algorithm = 'sha256') => {
  const h = createHash(algorithm);
  const buf = Buffer.alloc(1024*1024);
  const fd = fs.openSync(file,'r');
  try {
    for (let bytes; (bytes=fs.readSync(fd,buf))>0;) h.update(buf.subarray(0,bytes));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
};

function gitSource(name,offline) {
  const {commit,tree,url} = lock.git[name];
  const dir = input(name === 'gcc' ? 'gcc-src.git' : 'dist-'+name);
  const git = (...args) => execFileSync('git',['-C',dir,'-c','core.autocrlf=false',...args],
    {windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_REPLACE_OBJECTS:'1'}});
  if (!fs.existsSync(dir)) {
    assert.ok(!offline,'Missing Git source: '+name);
    fs.mkdirSync(dir);
    git('init','--bare','--quiet');
  }
  const hasRevision = () => {
    try { return git('rev-parse','--verify','--quiet',commit+'^{tree}').toString().trim() === tree; }
    catch { return false; }
  };
  if (!hasRevision()) {
    assert.ok(!offline,'Missing pinned tree: '+name);
    // Fedora exposes the release branch, but may reject a fetch by unadvertised object.
    git('fetch','--quiet','--no-tags',name==='gcc'?'--depth=1':'--depth=100',url,
      name==='gcc'?commit:'refs/heads/f44');
  }
  assert.ok(hasRevision(),'Unexpected Git tree: '+name);
  return (...args)=>git(...args,commit);
}

function checkFedoraSources(sources,pairs) {
  const files = Array.from(sources.matchAll(/^SHA512 \(([^)]+)\) = ([a-f0-9]{128})\r?$/gm));
  assert.deepEqual(files.map(x=>x[1]).sort(),Object.keys(pairs).sort(),'Unexpected Fedora source list');
  for (const [,name,expected] of files) assert.equal(digest(pairs[name],'sha512'),expected,name);
}

function fedora(stage,offline,add) {
  const dest = path.join(stage,'openconnectAndLibraries');
  const recipes = {};
  for (const name of ['gnutls','mingw-gcc']) {
    const git = gitSource(name,offline);
    const archive = path.join(dest,name+'-fedora.tar');
    git('archive','--format=tar','--output='+archive);
    recipes[name] = {sources:member(archive,'sources').toString(),spec:member(archive,name+'.spec').toString()};
    const spec = recipes[name].spec;
    for (const [,patch] of spec.matchAll(/^Patch\d*:\s+(\S+\.patch)\s*$/gm)) {
      assert.ok(member(archive,patch).length>0,patch);
    }
  }
  const gnu = recipes.gnutls;
  assert.match(gnu.spec,/^Version:\s+3\.8\.13\s*$/m);
  checkFedoraSources(gnu.sources,{
    'gnutls-3.8.13.tar.xz':input('fed-gnutls-upstream.tar.xz'),
    'gnutls-3.8.13.tar.xz.sig':input('gnutls-src.sig'),
    'gnutls-release-keyring.gpg':input('gnutls-upstream.gpg'),
    'gmp-6.2.1.tar.xz':input('gmp-src.xz'),
    'leancrypto-1.6.0.tar.gz':input('leancrypto-upstream.tar.gz'),
  });
  const spec = recipes['mingw-gcc'].spec;
  const revision = spec.match(/^%global gitrev (\w+)$/m)?.[1];
  assert.equal(revision,lock.git.gcc.commit);
  assert.match(spec,/^%global DATE 20260501$/m);
  assert.match(spec,/^%global gcc_version 16\.1\.1$/m);
  assert.match(spec,/^Release:\s+1%/m);
  const name='gcc-16.1.1-20260501';
  const tar=input(name+'.tar');
  if (!fs.existsSync(tar)) {
    const git = gitSource('gcc',offline);
    const tmp = tar+'.'+process.pid+'.tmp';
    try {
      git('archive','--format=tar','--prefix='+name+'/','--output='+tmp);
      assert.equal(digest(tmp),lock.git.gcc.tarSha256,'Unexpected GCC source archive');
      fs.renameSync(tmp,tar);
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  }
  assert.equal(digest(tar),lock.git.gcc.tarSha256,'GCC archive was modified');
  fs.copyFileSync(tar,path.join(dest,name+'.tar'));
  for (const file of ['COPYING3','COPYING.RUNTIME','COPYING3.LIB']) add('libgcc / '+file,member(tar,name+'/'+file));
  return {gcc:{commit:revision,tarSha256:lock.git.gcc.tarSha256},gnutls:{verifiedInputs:5}};
}

function credits() {
  const notices=new Map();
  function add(label,bytes) {
    const contents = bytes.toString('utf8').replaceAll('\r\n','\n').trim();
    assert.ok(contents.length>20 && !contents.includes('\0'),'Invalid notice: '+label);
    if (!notices.has(contents)) notices.set(contents,[]);
    notices.get(contents).push(label);
  }
  function render() {
    return [...notices].map(([body,ids])=>ids.join('\n')+'\n\n'+body+'\n').join('\n------------------------------------------------------------\n\n');
  }
  return {add,render};
}

function rpmNotices(scratch,add) {
  const map = {
    'mingw-gettext':'gettext-runtime/intl/COPYING.LIB','mingw-gmp':'COPYING.LESSERv3',
    'mingw-libtasn1':'COPYING.LESSERv2','mingw-libxml2':'Copyright','mingw-nettle':'COPYING.LESSERv3',
    'mingw-win-iconv':'readme.txt','mingw-winpthreads':'mingw-w64-libraries/winpthreads/COPYING',
    'mingw-zlib':'LICENSE','copr-lz4':'lib/LICENSE','copr-stoken':'COPYING.LIB',
  };
  const spdx = {};
  for (const [name,file] of Object.entries(map)) {
    const rpm = input(name+'.src.rpm');
    const source = list(rpm).find(f=>/^[\w.-]+\.tar\.(gz|xz|bz2)$/.test(f));
    assert.ok(source,name);
    const archive=path.join(scratch,source);
    fs.writeFileSync(archive,member(rpm,source));
    const license = member(rpm,'*.spec').toString().match(/^License:\s*(.+)$/mi)?.[1].trim();
    assert.ok(license,name);
    spdx[name]=license;
    add(name+' / '+file,member(archive,'*/'+file));
  }
  return spdx;
}

function chromium(add) {
  const z=input('naive.zip');
  const base='naiveproxy-'+lock.inputs['naive.zip'].url.split('/').pop()+'/';
  const read = name => member(z,base+name).toString();
  const notices=list(z).filter(f=>/\/(?:licen[cs]e|copying|copyright|notice)([.-][^/]*)?$/i.test(f));
  assert.ok(notices.includes(base+'src/LICENSE') && notices.includes(base+'LICENSE'));
  for (const name of notices.sort()) add('NaiveProxy / '+name.slice(base.length),member(z,name));
  const deps = read('src/DEPS');
  const perfetto = lock.inputs['perfetto-LICENSE'].url.split('/').at(-2);
  assert.ok(deps.includes(perfetto));
  const protobuf=fs.readFileSync(input('protobuf-readme'),'utf8').match(/^Revision: (\w+)/m)?.[1];
  assert.match(protobuf,/^[a-f\d]{40}$/);
  assert.ok(member(z,base+'src/third_party/protobuf/src/google/protobuf/arena.cc').equals(fs.readFileSync(input('protobuf-arena'))));
  for (const name of ['perfetto','protobuf']) add(name,fs.readFileSync(input(name+'-LICENSE')));
  const update=read('src/tools/clang/scripts/update.py');
  const clang=update.match(/^CLANG_REVISION = '([^']+)'/m)?.[1];
  const sub=update.match(/^CLANG_SUB_REVISION = (\d+)/m)?.[1];
  const gn=deps.match(/'gn_version': 'git_revision:([a-f\d]{40})'/)?.[1];
  const pgo=read('src/chrome/build/win64.pgo.txt').trim();
  assert.ok(clang && sub && gn && pgo.endsWith('.profdata'),'Review Windows toolchain inputs');
  const recipe=member(input('cronet-patch.zip'),'*/cmd/build-naive/cmd_build.go').toString();
  assert.ok(recipe.includes('is_cronet_build=true') && recipe.includes('use_sysroot=false'));
  return {notices:notices.length,perfetto,protobuf,clang:clang+'-'+sub,gn,pgo,
    build:'go run ./cmd/build-naive --target=windows/amd64 build'};
}

function supplement(stage,scratch,offline) {
  const {add,render}=credits();
  const sources=fedora(stage,offline,add);
  const packages=rpmNotices(scratch,add);
  const chromiumBuild=chromium(add);
  for (const [archive,files] of Object.entries({
    'openssl-ref.tar.gz':['LICENSE.txt'],'lz4.tar.gz':['lib/LICENSE'],'lzo.tar.gz':['COPYING'],
    'pkcs11.tar.bz2':['COPYING','COPYING.BSD','COPYING.GPL'],
    'fed-gnutls-upstream.tar.xz':['COPYING.LESSERv2'],'leancrypto-upstream.tar.gz':['LICENSE','LICENSE.bsd','LICENSE.gplv2'],
    'gmp-src.xz':['COPYING.LESSERv3'],'cronet-patch.zip':['LICENSE'],
  })) for (const name of files) add(archive+' / '+name,member(input(archive),'*/'+name));
  const body=render();
  fs.writeFileSync(path.join(stage,'COMPONENT-NOTICES.txt'),body);
  fs.writeFileSync(path.join(root,'LICENSES','COMPONENT-NOTICES.txt'),body);
  return {sources,packages,chromiumBuild,noticesSha256:digest(path.join(stage,'COMPONENT-NOTICES.txt'))};
}
module.exports={supplement,checkFedoraSources,credits,digest};
