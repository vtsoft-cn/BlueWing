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

function supplement(stage) {
  const {add,render}=credits();
  const chromiumBuild=chromium(add);
  add('cronet-patch.zip / LICENSE',member(input('cronet-patch.zip'),'*/LICENSE'));
  const body=render();
  fs.writeFileSync(path.join(stage,'COMPONENT-NOTICES.txt'),body);
  fs.writeFileSync(path.join(root,'LICENSES','COMPONENT-NOTICES.txt'),body);
  return {chromiumBuild,noticesSha256:digest(path.join(stage,'COMPONENT-NOTICES.txt'))};
}
module.exports={supplement,credits,digest};
