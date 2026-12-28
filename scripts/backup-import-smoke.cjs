// Run production preload, renderer, backup codec and database in a blank profile.
// Do not start the product main process, VPN, system proxy or a real node.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], {
    cwd: root, windowsHide: true, stdio: 'inherit', timeout: 45000, env
  });
  process.exitCode = child.status ?? 1;
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const build = process.argv[2] ? path.resolve(process.argv[2]) : root;
  const dist = path.join(build, 'dist');
  const work = path.join(root, 'temp', 'backup-import-ui');
  fs.mkdirSync(work, { recursive: true });
  const profile = fs.mkdtempSync(path.join(work, 'profile-'));
  app.setPath('userData', profile);
  process.env.BLUEWING_DATA_DIR = profile;
  app.disableHardwareAcceleration();
  const page = path.join(dist, 'renderer/index.html');
  const main = name => require(path.join(dist, 'main', name));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  app.whenReady().then(async () => {
    const { Database } = main('db/Database');
    const { BackupService } = main('db/backup/BackupService');
    const { WindowsBackupCodec } = main('db/backup/WindowsBackupCodec');
    const db = Database.getInstance(profile);
    assert.equal(db.getDataDir(), profile);
    assert.equal(db.getNodes().length, 0);
    const win = new BrowserWindow({
      show: false, width: 1200, height: 780, useContentSize: true,
      webPreferences: { preload: path.join(dist, 'preload/index.js'), sandbox: true, contextIsolation: true,
        offscreen: true, nodeIntegration: false, backgroundThrottling: false }
    });
    const ipc = main('security/IpcSecurity').guardedIpc(ipcMain, () => win, () => pathToFileURL(page).href);
    const values = {
      'updates:get':{phase:'idle'}, 'log:record': {status:'idle'}, 'care:get':{proxy:{condition:'inactive'},events:[],revision:0},
      'core:getState': 'stopped', 'core:getVersion': 'test', 'core:getRuleHealth': [],
      'evpn:getProfiles': [], 'evpn:getState': null, 'backup:getLatestLocalBackupInfo': { exists: false },
      'vpn:snapshot': { profiles: [], state: { state: 'idle', generation: 0 }, states: {}, encryptionAvailable: true, passwordSaved: {} }
    };
    for (const [name, value] of Object.entries(values)) ipc.handle(name, () => value);
    const reads = {
      'nodes:getAll': () => db.getNodes(), 'nodes:getActiveId': () => db.getActiveNodeId(),
      'subs:getAll': () => db.getSubscriptions(), 'routing:getRules': () => db.getRules(),
      'routing:getAppRules': () => db.getAppRules(), 'dns:get': () => db.getDns(),
      'settings:get': () => ({ ...db.getSettings(), theme: 'light' }),
      'settings:credentialStatus': () => db.credentialStatus()
    };
    for (const [name, fn] of Object.entries(reads)) ipc.handle(name, fn);
    let previews = 0, imports = 0;
    ipc.handle('backup:previewImport', (_, ...args) => {
      previews++;
      return BackupService.previewImport(...args);
    });
    ipc.handle('backup:importWithTransaction', (_, ...args) => {
      imports++;
      return BackupService.importWithTransaction(...args);
    });
    const code = 'migration-test-example';
    const nodes = [
      { id: 'main', type: 'vless', uuid: 'test-uuid', name: '示例服务器', server: 'example.org',
        port: 443, groupId: 'default', protocolFallbackId: 'backup' },
      { id: 'backup', type: 'hysteria2', password: 'test-password', name: '备用节点', server: 'example.org',
        port: 443, groupId: 'default', tls: true },
    ];
    const encode = options => WindowsBackupCodec.encode(nodes, [], [], [], db.getDns(), db.getSettings(),
      { profiles: true, settings: false, rules: false }, undefined, options);
    const encrypted = encode({ passphrase: code });
    const evaluate = (fn, arg) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + JSON.stringify(arg) + ')');
    const wait = async text => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(t => document.body.innerText.includes(t), text)) return;
        await sleep(60);
      }
      throw Error('Missing UI state: ' + text);
    };
    const click = async text => {
      await wait(text);
      await evaluate(t => {
        const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === t);
        if (!button || button.disabled) throw Error('No enabled button: ' + t);
        button.click();
      }, text);
      await sleep(100);
    };
    const select = content => evaluate(value => {
      const input = document.querySelector('input[data-restore-file]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([value], 'BlueWing-Transfer.bluewingbackup'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, content);
    const fill = text => evaluate(value => {
      const input = document.querySelector('#unlock-passphrase');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, text);
    const capture = async name => {
      await sleep(320);
      const shot = await win.webContents.capturePage();
      assert(!shot.isEmpty());
      fs.writeFileSync(path.join(work, name + '.png'), shot.toPNG());
    };
    await win.loadFile(page);
    await click('设置');
    await click('备份');
    await wait('高级选项 · 恢复与快照');
    await evaluate(() => document.querySelector('details[data-restore] summary').click());
    await wait('选择备份文件');
    await select(encrypted);
    await wait('解锁加密备份');
    await capture('unlock');
    await click('解锁并预览');
    await wait('请填写原备份口令');
    await fill('short');
    await click('解锁并预览');
    await wait('复制完整');
    assert.equal(previews, 0);
    await fill('wrong-test-passphrase');
    await click('解锁并预览');
    await wait('核对原口令后重试');
    assert.equal(await evaluate(() => document.body.innerText.includes('Error invoking')), false);
    await fill(code);
    await click('解锁并预览');
    await wait('预览并确认导入');
    assert.equal(imports, 0);
    assert.equal(db.getNodes().length, 0);
    await capture('preview');
    await click('取消');
    await select(encrypted);
    await wait('解锁加密备份');
    assert.equal(await evaluate(() => document.querySelector('#unlock-passphrase').value), '');
    await click('取消');
    await select(encode({}));
    await wait('预览并确认导入');
    await click('取消');
    assert.equal(imports, 0);
    await select(encrypted);
    await wait('解锁加密备份');
    await fill(code);
    await click('解锁并预览');
    await click('确认导入并应用');
    await wait('备份数据导入成功');
    assert.equal(imports, 1);
    db.reloadFromDisk();
    assert.equal(db.getActiveNodeId(), 'main');
    assert.equal(db.getNodes()[0].protocolFallbackId, db.getNodes()[1].id);
    assert.equal(db.getNodes()[1].password, nodes[1].password);
    await click('首页');
    await wait('双协议 · TCP 优先');
    console.log('PASS blank profile: empty, short, wrong, retry, cancel, plain backup, preview, confirm, reload and paired dashboard');
    win.destroy();
    app.exit(0);
  }).catch(e => { console.error(e.stack); app.exit(1); });
}
