// Read-only observer. The operator drives BlueWing in an authorized test environment.
// Only booleans, the UTC date and an implementation fingerprint are saved.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {createInterface} = require('node:readline/promises');
const root = path.resolve(__dirname,'..');
const output = path.join(root,'docs/review/vpn-acceptance.json');
const protocols = ['ras','openconnect'];
const checks = ['connected','resource','disconnected','reconnected','savedCredential','recovered'];

function fingerprint() {
  const digest = createHash('sha256');
  // Stable across Windows CRLF and Git's LF checkout. No user data or machine identifiers.
  const files = execFileSync('git',['ls-files','-z','--','src/main/system/vpn','src/utils/vpnProfiles.ts','bin/vpn','scripts/vpn-acceptance.cjs','scripts/vpn-snapshot.ps1'],
    {cwd:root,windowsHide:true,encoding:'utf8'}).split('\0').filter(Boolean).sort();
  assert.ok(files.length > 1);
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root,file));
    digest.update(file+'\0').update(/\.(ts|js|cjs|txt|ps1)$/.test(file) ? bytes.toString().replaceAll('\r\n','\n') : bytes);
  }
  return digest.digest('hex');
}

function keys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k=>Object.hasOwn(value,k));
}
function valid(data, current, partial = false) {
  if (!keys(data,['schema','fingerprint','tests']) || data.schema !== 1 || data.fingerprint !== current ||
      !data.tests || typeof data.tests !== 'object' || Array.isArray(data.tests)) return false;
  if (!partial && !keys(data.tests,protocols)) return false;
  return Object.entries(data.tests).every(([p,t]) => protocols.includes(p) && keys(t,['date',...checks]) &&
    typeof t.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(t.date) &&
    Number.isFinite(Date.parse(t.date)) && new Date(t.date).toISOString().slice(0,10) === t.date &&
    Date.parse(t.date) <= Date.now() && checks.every(k => t[k] === true));
}
function approved() {
  return fs.existsSync(output) && valid(JSON.parse(fs.readFileSync(output)),fingerprint());
}

function snapshot(protocol) {
  const script = path.join(__dirname,'vpn-snapshot.ps1');
  try {
    return JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',script,'-Protocol',protocol],
      {cwd:root,windowsHide:true,timeout:45000,encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  } catch { throw Error('无法读取 Windows VPN、路由或 DNS 状态。请在 Windows 的 PowerShell 7 环境中检查权限。'); }
}
function stateOK(baseline, now, connected) {
  return baseline.active === false && baseline.present === false && /^[A-F0-9]{64}$/.test(baseline.network) && (
    connected ? now.active === true && now.present === true :
      now.present === false && now.active === false && !!baseline.network && now.network === baseline.network);
}
async function main(protocol) {
  if (!protocol) {
    console.log('只读验收。手动连接前运行 npm run release:vpn -- ras 或 openconnect。');
    const prev = fs.existsSync(output) && JSON.parse(fs.readFileSync(output));
    const tests = prev && valid(prev,fingerprint(),true) ? prev.tests : {};
    for (const p of protocols) {
      console.log(p+'  '+(tests[p]?'已通过 '+tests[p].date:'待验收  npm run release:vpn -- '+p));
    }
    return;
  }
  assert.ok(protocols.includes(protocol),'仅支持 ras、openconnect');
  assert.ok(process.stdin.isTTY && !process.env.CI,'实机验收需要交互式终端，不能在 CI 执行。');
  const current = fingerprint();
  let data = {schema:1,fingerprint:current,tests:{}};
  const ui = createInterface({input:process.stdin,output:process.stdout});
  async function confirm(question) {
    if ((await ui.question(question+' 确认请输入 y，其他输入退出：')).trim().toLowerCase() !== 'y') {
      throw Error('已取消，没有写入记录。');
    }
  }
  try {
    if (fs.existsSync(output)) {
      const prev = JSON.parse(fs.readFileSync(output));
      if (valid(prev,current,true)) data=prev;
      else await confirm('已有记录不适用于当前版本，完成本次验收后重置旧记录？');
    }
    await confirm('请在已授权的隔离 Windows 环境启动对应代码构建的 BlueWing，保持被测 VPN 断开，其他网络设置不变。请勿输入凭据。');
    const baseline = snapshot(protocol);
    assert.ok(stateOK(baseline,baseline,false),'检测到已有进程、电话簿条目或无效基线，无法开始验收。');
    const passed = {};
    async function observe(connected) {
      for (let i=0;i<4;i++) {
        if (i) await new Promise(resolve=>setTimeout(resolve,2500));
        if (stateOK(baseline,snapshot(protocol),connected)) return true;
      }
      throw Error(connected?'未识别到对应的连接或随包程序。':'进程、电话簿、路由、DNS 或代理尚未恢复基线。');
    }
    await confirm('请在 BlueWing 中手动连接 '+protocol+' 并按授权保存测试凭据，连接是否成功？');
    passed.connected = await observe(true);
    await confirm('已核对内网资源可用并确认它确实经过本次 VPN？');
    passed.resource = true;
    await confirm('请从 BlueWing 正常断开。已完成？');
    passed.disconnected = await observe(false);
    await confirm('重新连接时保存的凭据可用，且测试资源仍可访问？');
    passed.reconnected = await observe(true);
    passed.savedCredential = true;
    await confirm('请在隔离环境按测试计划模拟异常并恢复网络，最后断开。已确认应用恢复且无异常残留？');
    passed.recovered = await observe(false);
    assert.equal(fingerprint(),current,'测试期间代码已变化，请重新验收。');
    data.tests[protocol] = {date:new Date().toISOString().slice(0,10),...passed};
    assert.ok(valid(data,current,true));
    const tmp=output+'.'+process.pid+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    fs.renameSync(tmp,output);
    console.log('已保存脱敏记录 docs/review/vpn-acceptance.json。尚缺',protocols.filter(p=>!data.tests[p]).join('、')||'无');
  } finally { ui.close(); }
}

if (require.main === module) main(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports = {valid,approved,stateOK,protocols,checks};
