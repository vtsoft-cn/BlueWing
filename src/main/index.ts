import { linux, systemProxyAvailable } from './system/Desktop';
import { isDeepStrictEqual } from 'node:util';
import { windowPalette } from './tray/ThemeIcon';
import { app, BrowserWindow, dialog, ipcMain as electronIpcMain, nativeTheme, powerMonitor, screen, session, shell } from 'electron';
import { guardedIpc } from './security/IpcSecurity';
import { PublicRecovery } from './net/PublicRecovery';
import { describeRecovery } from '../types/recovery';
import { ConnectionIntent } from './core/ConnectionIntent';
import { NetworkCare } from './core/NetworkCare';
import { readTasks } from './core/TaskInspection';
import type { ApplyChoice, RoutingArea } from '../types/networkCare';
import type { PublicPolicy, PolicyView } from '../types/publicPolicy';
import { lookupRules } from './net/LocalRules';
import { PolicyHistory } from './core/PolicyHistory';
import { QualityTests } from './net/QualityTests';
import { quickLatency } from '../utils/nodeSpeed';
import { canBackUpUpload, canPairUdp } from '../utils/routingPools';
import { affectsLiveExit, sameNodeConfig } from './core/NodeRuntime';
import { fetchTrafficSnapshot, TrafficSampler } from './core/TrafficSampler';
import path from 'path';
import { pathToFileURL } from 'url';
import fs from 'fs';
import dns from 'dns';
import { spawn } from 'child_process';
import { Database, UnsupportedDatabaseVersion } from './db/Database';
import { applyPendingPairing } from './db/ProtocolPairing';
import { resolveDataDir } from './system/DataDirResolver';
import { launchDataDir } from './system/LaunchDataDir';
import { isRunningAsAdmin } from './system/Elevation';
import { resourcePath } from './branding';
import { SingBoxManager } from './core/SingBoxManager';
import { settingsReload } from '../utils/networkSettings';
import { windowsBypass } from '../utils/sitePatterns';
import { ConfigGenerator } from './core/ConfigGenerator';
import { ProxySelectionService } from './core/ProxySelectionService';
import { RuleSetUpdater } from './core/RuleSetUpdater';
import { SystemProxy } from './system/SystemProxy';
import { ProxyLifecycle } from './system/ProxyLifecycle';
import { TakeoverLinkage } from './system/TakeoverLinkage';
import { TunAdapter } from './system/TunAdapter';
import { ElevatedRelaunch } from './system/ElevatedRelaunch';
import { ProcessScanner } from './system/ProcessScanner';
import { AppUpdates, cleanOldUpdates, updateRequestAllowed } from './net/AppUpdates';
import { TcpPing } from './net/TcpPing';
import { SpeedTestRunner } from './net/SpeedTestRunner';
import { WebsiteTests } from './net/WebsiteTests';
import { WebsiteError } from './net/WebsitePlan';
import { WebDAVSyncService } from './net/WebDAVSyncService';
import { BackupService, type BeforeRestore } from './db/backup/BackupService';
import { installScanPermissions } from './security/ScanPermissions';
import { SyncError } from './net/SyncPacket';
import { captureRestore, restoreNeedsReload } from './db/backup/RestoreRuntime';
import { randomUUID } from 'node:crypto';
import { subscriptionUrl } from './net/Profiles';
import { SubscriptionFetcher } from './net/SubscriptionFetcher';
import { SubscriptionRefresh } from './net/SubscriptionRefresh';
import { inspectRemoval, removeReviewed } from './net/NodeRemoval';
import type { RemovalTarget, RemovalPlan, ProxyNode } from '../types';
import { TrayManager } from './tray/TrayManager';
import { AppSettings, TrafficStats, Subscription, WireGuardProfile, WireGuardRuntime } from '../types';
import { failureCode } from './log/Operation';
import { LogManager } from './log/LogManager';
import { existingCorporateVpn, getCorporateVpn, setVpnRoutingInitializer } from './vpn/VpnService';
import { applyCorporateConfig } from './vpn/CorporateConfig';
import { VpnEngineManager } from './system/vpn/VpnEngineManager';

const coreConnectionIntent = new ConnectionIntent();
const websites = new WebsiteTests();
const qualityTests = new QualityTests();
function closePublicTests() {websites.clear(desktopOwner); qualityTests.clear(desktopOwner);}
const desktopOwner = Symbol('desktop');
let liveMixedPort: number | undefined;
const care = new NetworkCare({
  now: Date.now, tasks: readTasks, proxy: port => SystemProxy.inspect(port),
  detail: (message, level) => LogManager.getInstance().detail(message, level),
  publish(snapshot) {
    if (quitState === 'running' && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('care:changed', snapshot);
    }
  },
});
const recovery=new PublicRecovery({
  target:()=>{
    if(quitState!=='running'||coreConnectionIntent.isStopping)return;
    const db=Database.getInstance(),settings=db.getSettings();
    if(settings.routingMode==='direct')return;
    const node=db.getNodes().find(n=>n.id===db.getActiveNodeId());
    if(!node||node.credentialsUnavailable||node.rawOutbound)return;
    const sessions=existingCorporateVpn()?.snapshot().states??{};
    const protectedByVpn=Object.values(sessions).some(s=>s.state!=='idle'&&s.state!=='failed');
    return {id:node.id,server:node.server,port:node.port,type:node.type,
      listener:liveMixedPort??settings.mixedPort,protected:protectedByVpn};
  },
  publish:status=>{
    if(status)LogManager.getInstance().detail('公网自检 · '+status.reason+' · 第 '+status.attempt+' 次 · '+describeRecovery(status),'info','core');
    care.recovered(status);
  },
  restore:async current=>{
    if(!current()||Database.getInstance().pendingAreas.length||Database.getInstance().getSettings().tunEnabled||
        SingBoxManager.getInstance().getState()!=='crashed')return false;
    return handleCoreStart({shouldContinue:current});
  },
});
let mainWindow: BrowserWindow | null = null;
const rendererPage = () =>
  !app.isPackaged && process.env.VITE_DEV_SERVER_URL
    ? new URL(process.env.VITE_DEV_SERVER_URL).href
    : pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
const ipcMain = guardedIpc(electronIpcMain, () => mainWindow, rendererPage);
let armCamera: ((enabled:boolean)=>void) | undefined;
ipcMain.handle('sync:camera', (_,enabled) => armCamera?.(enabled));
let trafficTimer: NodeJS.Timeout | null = null;
let trafficSampler: TrafficSampler | undefined;
let corporateEventsBound = false;

// 在 app ready 之前为 Chromium 和各服务选定同一数据目录。
const exeDir = path.dirname(process.execPath || '');
const portableDataDir = path.join(exeDir, 'data');
const fallbackDataDir = linux ? path.join(app.getPath('appData'), 'BlueWingConnect') : path.join(
  process.env.APPDATA || path.join(process.env.USERPROFILE || 'C:\\', 'AppData', 'Roaming'),
  'BlueWingConnect'
);
const explicitDataDir=launchDataDir(process.argv,process.env.BLUEWING_DATA_DIR);
const appDataDir = explicitDataDir
  ? path.resolve(explicitDataDir)
  : linux ? fallbackDataDir : resolveDataDir(portableDataDir, fallbackDataDir, isRunningAsAdmin());
process.env.BLUEWING_DATA_DIR = appDataDir;

// 启动黑匣子:早于一切子系统(LogManager 尚未就绪)用裸 fs 记面包屑,
// 提权重启等"退出后再也没起来"类故障在每一步留下定位证据
const bootLog = (msg: string): void => {
  try {
    fs.mkdirSync(appDataDir, { recursive: true });
    fs.appendFileSync(
      path.join(appDataDir, 'boot.log'),
      `[${new Date().toISOString()}] pid=${process.pid} admin=${isRunningAsAdmin()} ${msg}\n`
    );
  } catch {}
};
bootLog(`boot: dataDir=${appDataDir}`);
app.setPath('userData', appDataDir);

// 安装器在向导阶段被取消时,data/ 可能仍留在同级 BlueWingDataUpgrade 暂存里
// (安装器无法挂钩取消事件):启动时发现便携 data/ 没有数据库而暂存里有,
// 自动收回——否则用户面对空配置,且暂存会在下次安装时被当作过期遗留删除。
if (appDataDir === portableDataDir) {
  try {
    const stashDir = path.join(exeDir, '..', 'BlueWingDataUpgrade');
    if (
      !fs.existsSync(path.join(portableDataDir, 'bluewing.json')) &&
      fs.existsSync(path.join(stashDir, 'bluewing.json'))
    ) {
      fs.cpSync(stashDir, portableDataDir, { recursive: true });
      fs.rmSync(stashDir, { recursive: true, force: true });
    }
  } catch {
    // 收回失败不阻断启动:暂存原样保留,留给下次安装或启动重试
  }
}

// 单实例锁:已有实例在跑时,二次启动直接退出(不做任何清理,那是已运行实例的职责),
// 并由已运行实例在 second-instance 事件里弹出/聚焦已有窗口,而不是创建新窗口。
// 锁竞争兜底:提权重启等场景下,新实例可能在旧实例(退出清理含核心停止/代理还原,
// 偶发可达数十秒)完全释放锁之前启动——立即退出会表现为"应用退出后再也没起来"。
// 短等重试吸收时序抖动,10 秒仍拿不到锁才放弃;whenReady 在锁落定前绝不初始化,
// 保证重试期间不闪窗(与 --bb-shutdown 的零闪窗承诺同一约束)。
let isSecondaryInstance = false;
// 提权重启竞态标志:由 ElevatedRelaunch 守候脚本传给提权实例。只有这种场景
// 下"旧实例正在退出清理(可达数十秒)、锁即将释放",重试拿锁才有意义。
const isElevatedRelaunch = process.argv.includes('--bb-elevated-relaunch');
const lockSettled = (async (): Promise<boolean> => {
  if (app.requestSingleInstanceLock()) {
    bootLog('single-instance lock acquired (first try)');
    return true;
  }
  // 锁被健康实例持有(用户双击图标唤起窗口的常规场景):它不会退出,重试
  // 注定失败——且每次重调 requestSingleInstanceLock 都会让运行中实例收到
  // second-instance,把用户刚点 X 收进托盘的窗口又拽出来(表现为"关闭钮
  // 连点多次才生效")。第一次调用已经完成了唤起通知,立即退出即可。
  if (!isElevatedRelaunch) {
    bootLog('single-instance lock held by running instance, exiting');
    return false;
  }
  bootLog('single-instance lock held by another instance, retrying');
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (app.requestSingleInstanceLock()) {
      bootLog(`single-instance lock acquired on retry ${i + 1}`);
      return true;
    }
  }
  bootLog('single-instance lock NOT acquired after 10s retries, exiting');
  return false;
})();

/**
 * 不同安装目录可以使用独立的 Electron 用户目录和实例锁。
 * 阻止两个实例同时修改系统代理或占用同一个核心端口。
 */
async function warnAndExitIfForeignInstance(): Promise<void> {
  if (process.platform !== 'win32') return;
  return new Promise((resolve) => {
    const script = `Get-Process 'BlueWing Connect' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Group-Object Path | ForEach-Object { $_.Name }`;
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    });
    let stdout = '';
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      resolve();
    }, 3000);
    proc.stdout?.on('data', (d) => (stdout += d.toString()));
    proc.on('close', () => {
      clearTimeout(timer);
      const paths = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && s.toLowerCase() !== process.execPath.toLowerCase());
      if (paths.length > 0) {
        dialog.showMessageBoxSync({
          type: 'warning',
          title: '检测到另一个青翼连接实例',
          message: `检测到另一个安装路径的 青翼连接 BlueWing Connect 正在运行,两个实例会互相覆盖系统代理设置:\n\n${paths.join('\n')}\n\n请先退出另一个实例,再打开本版本。`,
          buttons: ['确定'],
        });
        LogManager.getInstance().addLog(
          'warn',
          `检测到其他安装路径的青翼连接实例,已退出本实例: ${paths.join(' | ')}`,
          'app'
        );
        app.exit(0);
      }
      resolve();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function getWindowIcon(): string {
  return resourcePath(linux ? 'bluewing.png' : 'ico.ico') ?? '';
}

function createWindow(): void {
  const iconPath = getWindowIcon();

  // 窗口底色跟随主题设置,避免内容绘制前的颜色闪变(system 用 Electron nativeTheme 判定)
  const palette = windowPalette(Database.getInstance().getSettings(), nativeTheme.shouldUseDarkColors);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 980,
    // 页头(36px)占用纵向空间,最小/最大高度相应上移,保证内容区可用高度不变
    minHeight: 680,
    // 窗口尺寸上限:配合禁用最大化,避免在大屏上过度铺开
    maxWidth: 1600,
    maxHeight: 1040,
    frame: false,
    title: '青翼连接 BlueWing Connect',
    // 固定尺寸窗口:只保留最小化/关闭,不提供最大化
    maximizable: false,
    show: false,
    backgroundColor: palette.base,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      additionalArguments: linux && systemProxyAvailable() ? ['--bluewing-gnome-proxy'] : [],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  LogManager.getInstance().setMainWindow(mainWindow);
  if (!corporateEventsBound) {
    corporateEventsBound = true;
    getCorporateVpn().on('state', (state) => mainWindow?.webContents.send('vpn:state', state));
  }

  // 页头拖动兜底:窗口失焦(如 Alt+Tab)或关闭时停止移动循环,避免失控
  mainWindow.on('blur', stopHeaderDrag);
  mainWindow.on('hide', stopHeaderDrag);
  mainWindow.on('closed', stopHeaderDrag);

  // Open any external http(s) links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (url.startsWith('http:') || url.startsWith('https:')) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) closePublicTests();
  });
  mainWindow.webContents.on('destroyed', closePublicTests);
  mainWindow.webContents.on('render-process-gone', closePublicTests);
  armCamera = installScanPermissions(mainWindow.webContents,rendererPage);
  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    if (Database.getInstance().getSettings().startMinimized && !mainWindow?.isVisible()) {
      mainWindow?.setSkipTaskbar(true);
      return;
    }
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.on('close', (e) => {
    // 退出流程中必须放行窗口关闭,否则 app.quit() 会被此处中止,
    // 界面隐藏进托盘但所有进程残留(用户表现为"退出了但进程还在")
    if (quitState === 'running' && Database.getInstance().getSettings().closeToTray) {
      e.preventDefault();
      // Windows 下在 close 事件里同步 hide(),shell 会为这个"正在关闭"的窗口在
      // 任务栏残留一个点击无响应的死按钮(窗口已隐藏但按钮不消失):
      // 显式摘除任务栏按钮再隐藏,所有恢复显示路径统一挂回
      mainWindow?.setSkipTaskbar(true);
      mainWindow?.hide();
    }
  });

  TrayManager.getInstance().init(mainWindow, {
    connect: toggleCore,
    async select(id) {
      const result = await selectPublicExit(id);
      if (result !== 'confirm') return result;
      return await confirmTrayReload() && (await selectPublicExit(id, true)) === true;
    },
    async settings(change) {
      if (settingsReload(Database.getInstance().getSettings(), change) && !await confirmTrayReload()) return false;
      const ok = await saveSettings(change);
      broadcastSettingsChanged();
      return ok;
    },
  });
}

let quitState: 'running' | 'cleaning' | 'ready' = 'running';

// Separate in-memory network session. Neither Chromium cookies nor subscription
// credentials belong in a public version check.
const updatesDir = path.join(app.getPath('temp'), 'BlueWingUpdates');
let updateClient: Electron.Session | undefined;
const updates = new AppUpdates({
  current: app.getVersion(),
  directory: updatesDir,
  request(url, signal) {
    if (!updateClient) {
      updateClient = session.fromPartition('bluewing-app-updates', { cache: false });
      updateClient.webRequest.onBeforeRequest((details, next) => next({ cancel: !updateRequestAllowed(details.url) }));
    }
    return updateClient.fetch(url, {
      signal, credentials: 'omit', cache: 'no-store', redirect: 'follow',
      headers: { 'User-Agent': 'BlueWing-Update', Accept: url.startsWith('https://api.github.com/')
        ? 'application/vnd.github+json' : 'application/octet-stream' },
    });
  },
  notify(state) {
    if (quitState !== 'running') return;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updates:changed', state);
    if (state.error || ['available', 'ready', 'opened'].includes(state.phase)) {
      LogManager.getInstance().addLog(state.error ? 'warn' : 'info',
        '应用更新 · ' + (state.version || '') + ' ' + (state.error || state.phase), 'system');
    }
  },
  async confirm(version) {
    if (!mainWindow || mainWindow.isDestroyed() || quitState !== 'running') return false;
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question', title: '更新 BlueWing', message: '安装 BlueWing v' + version + '？',
      detail: '安装时会退出 BlueWing 并断开当前连接。请先保存工作，再按安装向导完成更新。',
      buttons: ['稍后', '打开安装程序'], defaultId: 0, cancelId: 0, noLink: true,
    });
    return result.response === 1 && quitState === 'running';
  },
  launch: file => quitState === 'running' ? shell.openPath(file) : Promise.resolve('quitting'),
});
function checkForUpdatesIfEnabled() {
  if (app.isPackaged && process.platform === 'win32' && quitState === 'running'
      && Database.getInstance().getSettings().autoCheckUpdates !== false) return updates.check('auto');
}
ipcMain.handle('updates:get', () => updates.snapshot());
// This updater verifies Windows installers. Linux uses its package manager.
if (!linux) {
  ipcMain.handle('updates:check', (_, mode) => mode === 'auto' ? checkForUpdatesIfEnabled() : updates.check());
  ipcMain.handle('updates:download', () => updates.download());
  ipcMain.handle('updates:cancel', () => updates.cancel());
  ipcMain.handle('updates:install', () => updates.install());
}

app.whenReady().then(async () => {
  // 锁未落定前不得做任何初始化(重试期间 app 可能已 ready,必须在此等待)
  bootLog('whenReady');
  if (!(await lockSettled)) {
    isSecondaryInstance = true;
    app.exit(0);
    return;
  }
  if (process.argv.includes('--bb-shutdown')) {
    // --bb-shutdown 作为首实例 = 没有运行中的实例可通知;立即退出,绝不启动完整
    // 应用(否则安装器的信号任务会凭空拉起应用主窗口一闪而过,用户看到"闪退")
    bootLog('bb-shutdown first instance, exiting');
    app.exit(0);
    return;
  }
  app.on('second-instance', (_e, commandLine) => {
    // 安装器升级信号:让位于安装流程,退出前由 before-quit 统一清理
    // (还原系统代理、停止核心),避免被强杀导致系统代理残留断网
    if (commandLine.includes('--bb-shutdown')) {
      LogManager.getInstance().addLog('info', '收到安装器升级请求,还原系统代理后退出', 'system');
      app.quit();
      return;
    }
    if (quitState !== 'running') return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      // 窗口可能处于关闭进托盘的隐藏状态(任务栏按钮已摘除),显示前挂回
      mainWindow.setSkipTaskbar(false);
      mainWindow.show();
      mainWindow.focus();
    }
  });

  await warnAndExitIfForeignInstance();
  if (quitState !== 'running') return;
  bootLog('foreign-instance check passed');
  const pairing = applyPendingPairing(Database.getInstance());
  if (pairing !== 'none') bootLog('protocol pairing: ' + pairing);

  initializeCoreLifecycle();
  createWindow();
  bootLog('main window created');
  if (app.isPackaged && process.platform === 'win32') {
    void cleanOldUpdates(updatesDir).catch(() => {});
    setTimeout(checkForUpdatesIfEnabled, 10_000).unref();
    setInterval(checkForUpdatesIfEnabled, 60 * 60_000).unref();
  }

  // A suspended transport cannot retain a truthful connected state. Require a fresh
  // company login after waking; the public proxy lifecycle remains independent.
  powerMonitor.on('suspend', () => {
    care.record('sleep');
    existingCorporateVpn()?.disconnect().catch(() => {});
  });
  powerMonitor.on('resume', () => {
    care.record('wake');
    recovery.request('resume');
    void care.checkProxy();
  });

  let polling = false;
  trafficTimer = setInterval(async () => {
    care.tick();
    const sampler = trafficSampler;
    if (!sampler || polling) return;
    const db = Database.getInstance();
    const settings = db.getSettings();
    polling = true;
    try {
      let reading;
      if (settings.clashApiEnabled === false) {
        reading = sampler.unavailable('disabled');
      } else {
        try {
          reading = sampler.sample(await fetchTrafficSnapshot(settings.clashApiPort || 9090));
        } catch {
          reading = sampler.unavailable('unavailable');
        }
      }
      // A late response from a stopped or replaced core belongs to the old session.
      if (sampler !== trafficSampler || quitState !== 'running' || mainWindow?.isDestroyed()) return;
      const activeNodeId = db.getActiveNodeId();
      const active = db.getNodes().find(n => n.id === activeNodeId);
      const ping = active && settings.routingMode !== 'direct' ? quickLatency(active) : undefined;
      const traffic: TrafficStats = { ...reading, latency: ping && ping > 0 ? ping : 0 };
      mainWindow?.webContents.send('core:traffic', traffic);
    } finally {
      polling = false;
    }
  }, 1000);

  // 清理上次异常退出残留的核心进程,避免占用端口导致本次启动失败
  await SingBoxManager.getInstance().cleanupOrphanCores();
  if (quitState !== 'running') return;

  // 订阅自动更新调度(此前 UI 的"自动更新"开关没有任何后端实现)
  const autoUpdateInitial = setTimeout(() => {
    checkSubscriptionAutoUpdates();
    const timer = setInterval(checkSubscriptionAutoUpdates, 30 * 60 * 1000);
    timer.unref();
  }, 60 * 1000);
  autoUpdateInitial.unref();

  // Check and clean residual system proxy if core is not active
  const settings = Database.getInstance().getSettings();
  await SystemProxy.initializeRecovery();
  if (quitState !== 'running') return;
  if (!settings.autoConnectOnLaunch || Database.getInstance().credentialStatus().mode !== 'normal') {
    SystemProxy.checkAndCleanResidual(settings.mixedPort || 2080);
  } else {
    // 自启连接是用户的常设意愿,等同显式发起(允许连接意图保护兜底)
    handleCoreStart({ userInitiated: true }).catch(error => bootLog('auto-connect failed: ' + String(error)));
  }
}).catch(error => {
  bootLog('initialization failed: ' + String(error));
  dialog.showErrorBox('BlueWing 启动未完成', error instanceof UnsupportedDatabaseVersion
    ? error.message + '\n' + path.join(appDataDir, 'bluewing.json')
    : '初始化未能完成，原始配置已保留。请从启动日志查看原因。');
  app.quit();
});

app.on('before-quit', async (event) => {
  if (isSecondaryInstance || quitState === 'ready') return;
  event.preventDefault();
  if (quitState === 'cleaning') return;
  quitState = 'cleaning';
  websites.dispose();
  qualityTests.dispose();
  updates.cancel();
  refresh.reset();
  recovery.stop();
  coreConnectionIntent.cancel();
  proxyLifecycle.invalidate();
  cancelTunAutoRecovery('应用退出');
  if (trafficTimer) {
    clearInterval(trafficTimer);
    trafficTimer = null;
  }

  const cleanupFailed = () => console.error('A shutdown step failed; continuing remaining cleanup');
  try {
    try { TrayManager.getInstance().destroy(); } catch { cleanupFailed(); }
    try { Database.getInstance().flushPending(); } catch { cleanupFailed(); }

    // Release WinINet while the local proxy still serves requests.
    const restored = await SystemProxy.restoreOnShutdown().catch(() => {
      cleanupFailed();
      return false;
    });
    const vpnResults = await Promise.allSettled([
      Promise.resolve().then(() => existingCorporateVpn()?.dispose()),
      Promise.resolve().then(() => VpnEngineManager.getInstance().shutdown()),
    ]);
    if (vpnResults.some(result => result.status === 'rejected')) cleanupFailed();
    try { await SingBoxManager.getInstance().stop(); } catch { cleanupFailed(); }
    if (!restored) await SystemProxy.restoreOriginal().catch(cleanupFailed);
  } finally {
    try {
      const log = LogManager.getInstance();
      await Promise.all([log.drain(), log.recording.stop()]);
      log.destroy();
    } catch { cleanupFailed(); }
    quitState = 'ready';
    app.quit();
  }
});

async function handleCoreStop(): Promise<boolean> {
  const trace = LogManager.getInstance().operation('系统恢复', 'system');
  trace.step('开始断开，先恢复系统代理');
  recovery.stop();
  const finishStopping = coreConnectionIntent.beginStop();
  cancelTunAutoRecovery('停止核心');
  try {
  const core = SingBoxManager.getInstance();
  await proxyLifecycle.stop();
  trace.step('系统代理停止流程完成，释放企业通道');
  try {
    await existingCorporateVpn()?.disconnect();
  } finally {
    await core.stop();
    await SystemProxy.recoverIfUnavailable();
    trace.step('核心停止，完成系统代理残留检查');
  }
  LogManager.getInstance().addLog('info', '代理核心引擎已停止连接', 'core');
  TrayManager.getInstance().updateMenu();
  return true;
  } catch (error) {
    trace.step('停止过程中发生错误 · ' + failureCode(error), 'error');
    throw error;
  } finally { finishStopping(); }
}

/**
 * 节点集合变化后,若原活跃节点已被删除(saveNodes 回落只改数据库,不碰运行中的核心):
 * - 广播 node:changed 同步渲染层高亮(此前仅手动切换路径广播,删除路径渲染层会停留在已删节点);
 * - 核心运行中:热切换到回落节点(运行配置本就含全部节点 outbound,通常瞬时完成,失败自动重载核心);
 * - 节点被全部删除:切换本机直连，保留 VPN 和系统代理入口。
 * - 无节点运行时首次添加节点:保留直连，直到用户明确选择代理节点。
 */
async function syncActiveNodeAfterNodesReplaced(prevActiveId: string): Promise<void> {
  const db = Database.getInstance();
  // 原活跃节点仍在列表(普通编辑/测速/排序):无需任何同步
  if (prevActiveId && db.getNodes().some((n) => n.id === prevActiveId)) return;

  const newActiveId = db.getActiveNodeId();
  mainWindow?.webContents.send('node:changed', newActiveId);

  if (SingBoxManager.getInstance().getState() !== 'running') return;

  if (!prevActiveId || !newActiveId) {
    LogManager.getInstance().addLog(
      'info',
      !newActiveId ? '节点列表已清空，切换为本机直连，公司 VPN 分流保持启用' : '已添加代理节点，当前保持本机直连；选择节点后切换代理',
      'app'
    );
    const result = await ProxySelectionService.selectDirect();
    broadcastSettingsChanged();
    if (!result.success) LogManager.getInstance().addLog('error', result.error || '本机直连应用失败', 'core');
    return;
  }

  const target = db.getNodes().find((n) => n.id === newActiveId);
  LogManager.getInstance().addLog(
    'info',
    `活跃节点被删除,已自动切换至: ${target?.name ?? newActiveId}`,
    'app'
  );
  if (db.getSettings().routingMode !== 'direct') {
    const result = await ProxySelectionService.selectNode(newActiveId);
    if (!result.success) LogManager.getInstance().addLog('error', result.error || '节点切换失败', 'core');
  }
}

/**
 * 节点列表任何主进程侧变更后统一广播全量列表。
 * 渲染层不再回传全量列表(旧 nodes:save 与订阅自动更新并发时会用过期列表覆盖新节点,
 * 且自动更新后渲染层列表过期、点击旧节点报"节点不存在"),以主进程为唯一事实源。
 */
function broadcastNodesChanged(): void {
  mainWindow?.webContents.send('nodes:changed', Database.getInstance().getNodes());
}

/**
 * 主进程侧改动设置(连接意图保护补开/托盘开关等)后同步渲染层,
 * 避免 UI 开关与数据库/注册表真实状态错位(渲染层只知道自己发起的保存)。
 */
function broadcastSettingsChanged(): void {
  mainWindow?.webContents.send('settings:changed', Database.getInstance().getSettings());
}

// Downloads, parsing failures and public-only imports leave company sessions
// alone. A restore reloads the running core only if a live path changed.
async function runBackupImport<T extends { success: boolean; runtimeApplied?: boolean }>(
  fn: (prepare: BeforeRestore) => Promise<T>
): Promise<T> {
  const db = Database.getInstance(), core = SingBoxManager.getInstance();
  let initial: ReturnType<typeof captureRestore> | undefined;
  let company = false, wasRunning = false;
  let pid: number | undefined;
  const res = await fn(async withCompany => {
    if (quitState !== 'running' || applyingRouting || ['starting','stopping'].includes(core.getState())) {
      throw new Error('请等待连接操作完成');
    }
    company = withCompany;
    if (company) await existingCorporateVpn()?.disconnect();
    if (quitState !== 'running') throw new Error('正在退出，已取消恢复');
    initial = captureRestore(db);
    wasRunning = core.getState() === 'running';
    pid = core.getPid();
  });
  if (!res.success || !initial) return res;
  if (company) existingCorporateVpn()?.reloadProfiles();
  if (!isDeepStrictEqual(initial.subscriptions, db.getSubscriptions()) ||
      !isDeepStrictEqual([...initial.nodes.values()], db.getNodes())) refresh.reset();
  const cleared = db.reconcileRouting(initial.saved);
  if (cleared.length) {
    if (db.pendingAreas.length) care.defer(db.pendingAreas, { when:'continue' });
    else care.finish('reset');
  }
  // A running node-free profile already uses a direct exit. Importing the
  // first node must not switch all of its traffic without an explicit choice.
  const unchangedCore = wasRunning && core.getState() === 'running' && pid === core.getPid();
  if (unchangedCore && !initial.selected && db.getActiveNodeId() && initial.settings.routingMode === db.getSettings().routingMode) {
    db.selectExit();
    initial.settings = { ...initial.settings, routingMode: 'direct' };
  }
  TrayManager.getInstance().updateMenu();
  broadcastNodesChanged();
  broadcastSubscriptions();
  broadcastSettingsChanged();
  mainWindow?.webContents.send('node:changed', db.getActiveNodeId());
  publishRouting();
  const reload = company || restoreNeedsReload(initial, db);
  LogManager.getInstance().detail('备份已恢复 · 企业接入=' + company + ' · 需要重载=' + reload +
    ' · 已替换的暂存项=' + (cleared.join(',') || '无'), 'info', 'app');
  if (unchangedCore && reload) {
    res.runtimeApplied = await handleCoreStart({ userInitiated:false });
    if (!res.runtimeApplied) LogManager.getInstance().addLog('warn','备份已保存，但运行配置未应用，请检查日志后重新连接','app');
  }
  return res;
}

// ---------------------------------------------------------------------------
// TUN 网卡冲突自动恢复
// wintun 网卡(BlueWingTun)设备删除是异步的:强杀持有网卡的孤儿核心、或停止后
// 快速重启,都会让下一个 sing-box 撞上幽灵设备而在启动约 15s 后 FATAL 退出
// (实测:提权重启后首次连接必断、手动再连即好)。以下把"手动再连"自动化:
// - 启动失败且特征为 TUN 网卡冲突 → 清除幽灵设备后立即重试(handleCoreStart);
// - 连续失败 → 有界延迟自动重连(设备异步清理需要时间,上限 2 次);
// - 启动成功后 30s 内异常退出 → 延迟自动重连一次。
// 用户任何手动连接/断开与核心成功运行都会取消待执行的定时器,不与用户意图对抗。
// ---------------------------------------------------------------------------
const TUN_FATAL_RETRY_MAX = 2;
const TUN_FATAL_RETRY_DELAY_MS = 20_000;
let tunFatalRetryTimer: NodeJS.Timeout | null = null;
let tunFatalRetryCount = 0;
let tunCrashReconnectTimer: NodeJS.Timeout | null = null;
let lastCoreStartOkAt = 0;
let lastCoreStartHadTun = false;

function cancelTunAutoRecovery(reason: string): void {
  const hadPending = tunFatalRetryTimer !== null || tunCrashReconnectTimer !== null;
  if (tunFatalRetryTimer) {
    clearTimeout(tunFatalRetryTimer);
    tunFatalRetryTimer = null;
  }
  if (tunCrashReconnectTimer) {
    clearTimeout(tunCrashReconnectTimer);
    tunCrashReconnectTimer = null;
  }
  if (hadPending) {
    LogManager.getInstance().addLog('info', `TUN 自动重连已取消: ${reason}`, 'core');
  }
}

/** 两次启动尝试均因 TUN 网卡冲突失败:设备异步清理需要时间,计划有界延迟重连 */
function scheduleTunFatalRetry(): void {
  if (tunFatalRetryTimer) return;
  if (tunFatalRetryCount >= TUN_FATAL_RETRY_MAX) {
    LogManager.getInstance().addLog(
      'warn',
      'TUN 网卡冲突自动重连已达上限,请稍后手动点击连接重试(或重启系统清理网卡设备)',
      'core'
    );
    return;
  }
  tunFatalRetryCount++;
  LogManager.getInstance().addLog(
    'warn',
    `TUN 网卡设备仍在异步清理,${TUN_FATAL_RETRY_DELAY_MS / 1000} 秒后自动重连 (第 ${tunFatalRetryCount}/${TUN_FATAL_RETRY_MAX} 次),无需手动操作`,
    'core'
  );
  tunFatalRetryTimer = setTimeout(() => {
    tunFatalRetryTimer = null;
    LogManager.getInstance().addLog('info', 'TUN 网卡清理等待完成,正在自动重连...', 'core');
    handleCoreStart({ userInitiated: true }).catch(() => {});
  }, TUN_FATAL_RETRY_DELAY_MS);
}

async function handleCoreStart(options?: { userInitiated?: boolean; shouldContinue?: () => boolean; applySavedRouting?: boolean }): Promise<boolean> {
  const trace = LogManager.getInstance().operation('代理', 'core');
  try {
    if (quitState !== 'running' || coreConnectionIntent.isStopping) return false;
    if (options?.shouldContinue && !options.shouldContinue()) return false;
    const isCurrent = coreConnectionIntent.begin(options?.shouldContinue);
    const db = Database.getInstance();
    const core = SingBoxManager.getInstance();
    const settings = db.getSettings();
    const nodes = db.getNodes();
    const activeNodeId = db.getActiveNodeId();
    trace.step('检查启动条件 · ' + (options?.userInitiated ? '连接' : '更新配置') +
      ' · ' + settings.routingMode + ' · 节点 ' + nodes.length + ' · TUN ' + !!settings.tunEnabled +
      ' · 系统代理 ' + !!settings.systemProxyEnabled + ' · 本地端口 ' + settings.mixedPort);
    if ((settings.routingMode !== 'direct' && (nodes.find(n => n.id === activeNodeId) || nodes[0])?.credentialsUnavailable) || db.credentialStatus().lockedSettings.includes('inboundPass')) {
      LogManager.getInstance().addLog('warn', '所选节点或代理认证凭据暂时不可读取，原配置已保留。请重新填写密码或添加节点。', 'app');
      trace.step('凭据暂不可用', 'warn');
      return false;
    }

    if (nodes.length === 0) {
      LogManager.getInstance().addLog(
        'info',
        '未配置代理节点，普通流量使用本机直连，VPN 资源继续按接入配置分流。',
        'app'
      );
    }

    // TUN 连接门禁:设置已启用 TUN 但当前非管理员——此前会静默剥除 TUN 入站并兜底
    // 开系统代理,TUN 开关停留在"假开启"且用户全程无感(用户实测所见:未提示就开了
    // 系统代理)。改为拒绝启动并弹既有提权引导(connect 上下文):确认=以管理员
    // 重启;取消=关闭 TUN 改用系统代理连接。手动/托盘/自启等 userInitiated 路径
    // 全部收口于此;核心运行中的配置重载(非 userInitiated)不受影响。
    if (options?.userInitiated && settings.tunEnabled && !core.isAdmin()) {
      LogManager.getInstance().addLog(
        'info',
        'TUN 模式已开启,但应用未以管理员身份运行:请选择以管理员重启启用 TUN,或改用系统代理连接',
        'app'
      );
      // 弹窗挂在主窗口内:窗口可能隐藏在托盘,先恢复显示并聚焦
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setSkipTaskbar(false);
        mainWindow.show();
        mainWindow.focus();
      }
      trace.step('等待管理员授权 · TUN_ELEVATION_REQUIRED', 'warn');
      mainWindow?.webContents.send('tun:elevation-required', 'connect');
      return false;
    }

    // 连接意图保护:仅用户显式发起的连接(core:start/重启/自启/托盘连接)且系统代理与
    // TUN 都未启用时,才自动补开系统代理开关——否则点"连接"后流量没有任何出口,
    // 界面却显示"已连接"。设置/规则变更触发的重载绝不能触碰用户的代理开关:
    // 连接中主动关闭系统代理的意图必须被尊重(此前重载即被强制重开,注册表与 UI 错位)。
    if (SystemProxy.shouldAutoEnableSystemProxy(options?.userInitiated === true, settings)) {
      settings.systemProxyEnabled = true;
      db.saveSettings({ systemProxyEnabled: true });
      broadcastSettingsChanged();
      LogManager.getInstance().addLog(
        'info',
        '系统代理开关未启用,已自动开启以使本次连接生效(可在首页随时关闭)',
        'app'
      );
    }

    trace.step('准备企业接入资源');
    const corporateRuntime = await getCorporateVpn().prepareRuntime();
    if (!isCurrent()) { trace.step('操作已取消或被后续请求取代'); return false; }
    const routes = options?.applySavedRouting ? db.savedRouting : db.liveRouting;
    trace.step('生成路由配置 · 企业接入 ' + corporateRuntime.profiles.length + ' · 路由 ' + routes.sites.length +
      ' · 应用规则 ' + routes.apps.length + ' · DNS ' + routes.dns.mode);
    SystemProxy.setCorporateRouting(corporateRuntime.profiles.length > 0);
    const config = ConfigGenerator.generate(
      activeNodeId,
      nodes,
      routes.sites,
      routes.apps,
      routes.dns,
      { ...settings, logLevel: routes.logLevel },
      undefined,
      corporateRuntime,
      VpnEngineManager.getInstance().getSplitConfig()
    );

    if (options?.applySavedRouting) {
      // Check the candidate while the previous core is still serving traffic.
      // start() will validate the final VPN-enriched config again.
      const validation = await core.validate(config);
      if (!isCurrent() || core.getState() !== 'running') return false;
      if (!validation.valid) {
        trace.step('配置预检失败，保留运行中的线路 · ' + validation.error, 'error');
        return false;
      }
      db.releaseRouting();
      care.finish();
    }
    trace.step('启动路由核心');
    let started = await core.start(config, isCurrent);
    if (!started) {
      if (!isCurrent()) { trace.step('操作已取消或被后续请求取代'); return false; }
      // 规则源下载被间歇性重置等瞬时故障:自动重试一次,避免用户手动反复点击
      trace.step('核心首次启动失败 · 等待 2000ms 后重试', 'warn');
      // TUN 网卡冲突(幽灵设备,特征见 SingBoxManager.consumeTunAdapterFatal):
      // 重试前主动做 PnP 级清除,大概率一次救回
      if (core.consumeTunAdapterFatal()) {
        LogManager.getInstance().addLog('info', '检测到 TUN 网卡设备冲突,正在清除残留设备后重试...', 'core');
        const res = await TunAdapter.removeStale(8000);
        LogManager.getInstance().addLog(
          res.cleared ? 'info' : 'warn',
          res.cleared ? 'TUN 网卡残留设备已清除' : 'TUN 网卡设备清除未完成,仍将重试',
          'core'
        );
      }
      await new Promise((r) => setTimeout(r, 2000));
      if (!isCurrent()) { trace.step('操作已取消或被后续请求取代'); return false; }
      started = await core.start(config, isCurrent);
    }
    if (!isCurrent()) { trace.step('操作已取消或被后续请求取代'); return false; }
    if (started) {
      getCorporateVpn().publicCoreStarted(corporateRuntime);
      trace.step('路由核心就绪，等待系统代理同步');
      // TUN 早期崩溃自动重连的判定基准(见 stateChange 订阅);config 经权限剥除
      // 后就地变更,此处读到的是真实生效的入站
      lastCoreStartOkAt = Date.now();
      lastCoreStartHadTun =
        Array.isArray(config.inbounds) && config.inbounds.some((i: any) => i.type === 'tun');
      tunFatalRetryCount = 0;
      if (!(await proxyLifecycle.settled())) {
        trace.step('系统代理同步未完成，请查看网络恢复日志', 'warn');
      }
      if (!isCurrent()) { trace.step('操作已取消或被后续请求取代'); return false; }
      // 保护性兜底:配置含 TUN 但因非管理员权限被剥除,且系统代理为关——自动开启
      // 系统代理,兑现"已安全回退为系统代理模式"的日志承诺,避免连接空转无出口
      if (core.wasTunStrippedLastStart() && (await TakeoverLinkage.ensureProxyWhenTunStripped(isCurrent))) {
        broadcastSettingsChanged();
      }
    } else {
      // 两次尝试均失败且特征为 TUN 网卡冲突:设备异步清理需要时间,计划有界自动
      // 重连(把用户"过一会再点一次连接"自动化);其余失败保持原有手动提示语义
      if (core.consumeTunAdapterFatal()) scheduleTunFatalRetry();
      trace.step('路由核心启动失败 · CORE_START_FAILED', 'error');
    }
    TrayManager.getInstance().updateMenu();
    if (started) trace.step('配置生效 · TUN ' + lastCoreStartHadTun);
    return started;
  } catch (error) {
    trace.step('启动中断 · ' + failureCode(error) + ' · ' + String(error), 'error');
    throw error;
  }

}

// -------------------------------------------------------------
// VPN 接入(应用内直接登录第三方 VPN 账号)
// -------------------------------------------------------------
// 仅在 WireGuard 的启用状态或网络配置变化时重载分流。
let vpnNetworkSignature = '';
let vpnReloadTimer: NodeJS.Timeout | null = null;
VpnEngineManager.getInstance().on('state', (info: WireGuardRuntime) => {
  mainWindow?.webContents.send('evpn:state', info);
  const sig =
    info.state === 'enabled'
      ? [info.profileId, ...[...info.routes].sort(), ...info.dnsServers].join('|')
      : '';
  if (sig === vpnNetworkSignature) return;
  vpnNetworkSignature = sig;
  if (SingBoxManager.getInstance().getState() !== 'running') return;
  if (vpnReloadTimer) clearTimeout(vpnReloadTimer);
  vpnReloadTimer = setTimeout(() => {
    vpnReloadTimer = null;
    if (SingBoxManager.getInstance().getState() === 'running') {
      LogManager.getInstance().addLog(
        'info',
        'VPN 网络信息变化,重载核心配置以更新内网分流规则',
        'app'
      );
      handleCoreStart();
    }
  }, 800);
  vpnReloadTimer.unref?.();
});

function broadcastVpnProfilesChanged(): void {
  mainWindow?.webContents.send('evpn:profiles', Database.getInstance().getVpnProfiles());
}

ipcMain.handle('evpn:getProfiles', () => Database.getInstance().getVpnProfiles());
ipcMain.handle('evpn:saveProfile', (_, profile: WireGuardProfile) => {
  const db = Database.getInstance();
  const active = VpnEngineManager.getInstance().getState();
  if (active?.state === 'enabled' && active.profileId === profile?.id) return false;
  if (!db.upsertVpnProfile(profile)) return false;
  broadcastVpnProfilesChanged();
  return true;
});
ipcMain.handle('evpn:deleteProfile', async (_, id: string) => {
  const db = Database.getInstance();
  const manager = VpnEngineManager.getInstance();
  if (manager.getState()?.profileId === id && manager.getState()?.state !== 'disconnected') {
    await manager.disconnect();
  }
  const deleted = db.deleteVpnProfile(id);
  if (deleted) broadcastVpnProfilesChanged();
  return deleted;
});
ipcMain.handle('evpn:connect', (_, id: string) =>
  VpnEngineManager.getInstance().connect(id)
);
ipcMain.handle('evpn:disconnect', (_, id: string, since: number) =>
  VpnEngineManager.getInstance().disconnectIfCurrent(id, since)
);
ipcMain.handle('evpn:getState', () => VpnEngineManager.getInstance().getState());
ipcMain.handle('system:openPath', (_, p: string) => {
  if (typeof p !== 'string' || !p) return false;
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch {}
  shell.openPath(p);
  return true;
});

// -------------------------------------------------------------
// IPC Handlers
// -------------------------------------------------------------

// Corporate VPN IPC is intentionally narrow and restricted to the top-level app frame.
for (const [name, handler] of Object.entries({
  snapshot: () => getCorporateVpn().snapshot(),
  save: (profile: unknown) => getCorporateVpn().save(profile),
  remove: (id: string) => getCorporateVpn().remove(id),
  connect: (id: string, password: string) => getCorporateVpn().connect(id, password),
  disconnect: (id?: string, expected?: import('../types/corporateVpn').VpnDisconnectCheck[]) => getCorporateVpn().disconnect(id, expected),
  discover: (id: string) => getCorporateVpn().discover(id),
  certificate: (id: string) => getCorporateVpn().certificate(id),
  respond: (id: string, generation: number, value: string, profileId: string) => getCorporateVpn().respond(id, generation, value, profileId),
  clearCredentials: (id: string) => getCorporateVpn().clearCredentials(id),
  savePassword: (id: string, password: string, remember: boolean) => getCorporateVpn().savePassword(id, password, remember),
  listHttp: (id: string) => getCorporateVpn().listHttp(id),
  readHttp: (id: string, name: string) => getCorporateVpn().readHttp(id, name),
  readDiagnostics: (id: string, attempt?: string) => getCorporateVpn().readDiagnostics(id, attempt),
  openDiagnostics: async (id: string) => {
    const error = await shell.openPath(getCorporateVpn().diagnosticFile(id));
    if (error) throw new Error(error);
  },
  clearDiagnostics: (id: string) => getCorporateVpn().clearDiagnostics(id),
  reprobe: (id: string, generation: number) => getCorporateVpn().reprobe(id, generation),
  clearDiscoveredTargets: (id: string) => getCorporateVpn().clearDiscoveredTargets(id),
  apply: () => handleCoreStart({ userInitiated: true }),
})) {
  ipcMain.handle(`vpn:${name}`, (event, ...args: any[]) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('VPN IPC sender rejected');
    return (handler as (...args:any[])=>unknown)(...args);
  });
}

// Logs
ipcMain.handle('log:read', (_, after?: string, original?: boolean, around?: number, query?: import('../utils/logQuery').LogQuery, focus?: string) => {
  const log = LogManager.getInstance();
  return original === true ? log.originals.read(after, around, query, focus) : log.readAfter(after);
});
ipcMain.handle('log:clear', async () => {
  await LogManager.getInstance().clearLogs();
  return true;
});
ipcMain.handle('log:export', async (_, ids?: string[], original?: boolean, scope?: import('../utils/logQuery').LogScope) => {
  return LogManager.getInstance().exportLogs(undefined, ids, original === true, scope);
});
// Only the main process selects the directory and creates a new file.
// A renderer cannot supply an arbitrary write path or overwrite a recording.
ipcMain.handle('log:record', async (_, action: 'get' | 'start' | 'stop' | 'reveal') => {
  const log = LogManager.getInstance();
  const state = log.recording.snapshot();
  if (!mainWindow || mainWindow.isDestroyed() || quitState !== 'running') return state;
  if (action === 'reveal' && state.file) shell.showItemInFolder(state.file);
  if (action === 'stop') return log.recording.stop();
  if (action === 'start' && state.status !== 'recording') {
    const dir = await dialog.showOpenDialog(mainWindow, {
      title: '保存原始日志的本机目录（包含真实地址和路径，请勿公开）',
      buttonLabel: '开始录制', properties: ['openDirectory', 'createDirectory'],
    });
    if (!dir.canceled && dir.filePaths[0] && quitState === 'running') {
      const result = await log.recording.start(dir.filePaths[0]);
      if (result.status === 'recording') {
        const db = Database.getInstance(), settings = db.getSettings();
        const node = db.getNodes().find(n => n.id === db.getActiveNodeId());
        const route = settings.routingMode === 'direct' || !node ? '本机直连' : node.name + ' · ' + node.type + ' · ' + node.server + ':' + node.port;
        log.detail('开始录制 · BlueWing ' + app.getVersion() + ' · 核心=' + SingBoxManager.getInstance().getState() +
          ' · ' + route + ' · 模式=' + settings.routingMode + ' · 系统代理=' + settings.systemProxyEnabled +
          ' · TUN=' + settings.tunEnabled + ' · 监听端口=' + (liveMixedPort ?? '未启动') +
          ' · DNS=' + db.liveRouting.dns.mode, 'info', 'app');
        void care.checkProxy();
        void care.recordingStarted();
      }
    }
  }
  return log.recording.snapshot();
});

// Window controls
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:close', () => mainWindow?.close());

// 页头手动拖动:Chromium/Electron 缺陷(electron#40610 等)——内容区一旦发生滚动,
// draggable regions 缓存与实际位置错位且不再重发,-webkit-app-region 的页头拖动随之失效
// (渲染层任何强制重算手段均无效,实测仅 scrollTop 归零才恢复)。因此页头不再依赖
// app-region,改为渲染层 pointerdown 通知主进程,由主进程跟随光标移动窗口,完全绕开该缺陷。
// 本应用为固定尺寸窗口(不可最大化),不涉及磁贴吸附,无原生标题栏拖动的额外能力损失。
let headerDrag: { win: BrowserWindow; offX: number; offY: number; w: number; h: number; last: Electron.Point; timer: NodeJS.Timeout; startedAt: number } | null = null;
const stopHeaderDrag = () => {
  if (!headerDrag) return;
  clearInterval(headerDrag.timer);
  headerDrag = null;
};
ipcMain.on('window:drag-begin', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || headerDrag) return;
  const pt = screen.getCursorScreenPoint();
  const b = win.getBounds();
  headerDrag = {
    win,
    offX: pt.x - b.x,
    offY: pt.y - b.y,
    w: b.width,
    h: b.height,
    last: pt,
    startedAt: Date.now(),
    timer: setInterval(() => {
      const d = headerDrag;
      if (!d || d.win.isDestroyed()) return stopHeaderDrag();
      // 兜底:渲染层异常导致 pointerup 丢失时,30 秒后强制结束,避免窗口无限跟随光标
      if (Date.now() - d.startedAt > 30_000) return stopHeaderDrag();
      const p = screen.getCursorScreenPoint();
      if (p.x === d.last.x && p.y === d.last.y) return;
      d.last = p;
      d.win.setBounds({ x: p.x - d.offX, y: p.y - d.offY, width: d.w, height: d.h });
    }, 10),
  };
});
ipcMain.on('window:drag-end', stopHeaderDrag);
ipcMain.handle('system:openExternal', (_, url: string) => {
  if (url && (url.startsWith('http:') || url.startsWith('https:'))) {
    shell.openExternal(url);
    return true;
  }
  return false;
});
ipcMain.handle('system:isAdmin', () => SingBoxManager.getInstance().isAdmin());
ipcMain.handle('system:relaunchAsAdmin', () => {
  if (linux) return false;
  ElevatedRelaunch.relaunch();
  return true;
});

// TUN 提权引导弹窗的"以管理员身份重启"确认:落库(含互斥联动)→广播→提权重启。
// 由渲染层自定义弹窗触发(不再使用系统原生对话框)
ipcMain.handle('tun:enableElevated', () => {
  if (linux) return false;
  const db = Database.getInstance();
  const settings = db.getSettings();
  const patch = TakeoverLinkage.exclusivityPatch(
    settings,
    { tunEnabled: true, systemProxyEnabled: settings.systemProxyEnabled },
    true
  );
  db.saveSettings({ tunEnabled: true, ...(patch || {}) });
  broadcastSettingsChanged();
  LogManager.getInstance().addLog('info', '已保存 TUN 设置,正在以管理员身份重启应用...', 'app');
  ElevatedRelaunch.relaunch();
  return true;
});
ipcMain.handle('system:flushDns', async () => {
  if (linux) return { success: false, message: '请使用当前 Linux 发行版的 DNS 管理工具。' };
  return new Promise((resolve) => {
    const cp = spawn('ipconfig.exe', ['/flushdns'], { windowsHide: true });
    cp.on('close', (code) => {
      if (code === 0) {
        LogManager.getInstance().addLog('info', 'Windows 本地 DNS 缓存已成功刷新 (ipconfig /flushdns)', 'system');
        resolve({ success: true, message: 'Windows 本地 DNS 缓存已成功刷新！' });
      } else {
        LogManager.getInstance().addLog('warn', `刷新 DNS 缓存返回代码: ${code}`, 'system');
        resolve({ success: false, message: `刷新失败，退出代码: ${code}` });
      }
    });
    cp.on('error', (err) => {
      LogManager.getInstance().addLog('warn', `刷新 DNS 缓存失败: ${err.message}`, 'system');
      resolve({ success: false, message: err.message });
    });
  });
});
ipcMain.handle('system:getAppVersion', () => app.getVersion());

// Core
// 用户手动连接/重启会取消待执行的 TUN 自动重连(用户意图优先,避免定时器
// 迟到触发一次多余的停止-重启)
let confirmingStop = false;
async function toggleCore(connect: boolean, onStopAccepted?: () => void) {
  if (confirmingStop) return false;
  if (!connect) {
    const active = () => {
      const vpn = existingCorporateVpn()?.snapshot();
      return vpn?.profiles.filter(p => !['idle','failed'].includes(vpn.states[p.id]?.state ?? 'idle'))
        .map(p => ({ id:p.id, name:p.name, generation:vpn.states[p.id].generation })) ?? [];
    };
    const sessions = active();
    if (sessions.length) {
      confirmingStop = true;
      try {
        const options: Electron.MessageBoxOptions = {
          type:'warning', title:'BlueWing Connect', message:'停止代理也会断开下列企业 VPN',
          detail:sessions.map(p => '• ' + p.name).join('\n') + '\n\n如需保留公司接入，可改选本机直连。',
          buttons:['取消','停止代理并断开接入'], defaultId:0, cancelId:0, noLink:true,
        };
        const answer = mainWindow?.isVisible() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
        if (answer.response !== 1 || quitState !== 'running' || active().some(p =>
          !sessions.some(before => p.id === before.id && p.generation === before.generation))) return false;
      } finally { confirmingStop = false; }
    }
  }
  // The dashboard can acknowledge the click as soon as confirmation passes.
  // Proxy restoration and corporate teardown may precede the core event by seconds.
  if (!connect) onStopAccepted?.();
  recovery.stop();
  cancelTunAutoRecovery(connect ? '用户手动连接' : '用户手动断开');
  return connect ? handleCoreStart({ userInitiated: true }) : handleCoreStop();
}
ipcMain.handle('core:start', () => toggleCore(true));
ipcMain.handle('core:stop', ({sender}) => toggleCore(false, () => {
  if (!sender.isDestroyed()) sender.send('core:stopAccepted');
}));
ipcMain.handle('core:getState', () => SingBoxManager.getInstance().getState());
ipcMain.handle('core:getRuleHealth', () => SingBoxManager.getInstance().getRuleHealth());

ipcMain.handle('core:getVersion', () => SingBoxManager.getInstance().getVersion());
ipcMain.handle('core:getLiveConfig', () => SingBoxManager.getInstance().getLiveConfig());
ipcMain.handle('core:validateConfig', () => {
  const db = Database.getInstance();
  const config = ConfigGenerator.generate(
    db.getActiveNodeId(),
    db.getNodes(),
    db.getRules(),
    db.getAppRules(),
    db.getDns(),
    db.getSettings(),
    undefined,
    getCorporateVpn().policy.runtime(),
    VpnEngineManager.getInstance().getSplitConfig()
  );
  return SingBoxManager.getInstance().validate(config);
});

// Forward core state change
setVpnRoutingInitializer(isCurrent => handleCoreStart({
  userInitiated: SingBoxManager.getInstance().getState() !== 'running',
  shouldContinue: isCurrent,
}));
const proxyLifecycle = new ProxyLifecycle({
  running: () => SingBoxManager.getInstance().getState() === 'running',
  pid: () => SingBoxManager.getInstance().getPid(),
}, () => {
  const db = Database.getInstance();
  const settings = db.getSettings();
  const [systemProxyBypassLan, exclusions] = windowsBypass(db.liveRouting.sites, db.liveRouting.apps, settings.systemProxyBypassLan, db.liveRouting.dns.hosts);
  return { ...settings, systemProxyBypassLan, exclusions };
});
function initializeCoreLifecycle(): void {
  // Creating the manager reads the encrypted database. Register listeners only after app readiness.
  SingBoxManager.getInstance().on('ruleHealth', health => {
    care.routes(health);
    if (quitState === 'running') mainWindow?.webContents.send('core:ruleHealth', health);
  });
SingBoxManager.getInstance().setConfigEnricher(async config=>{
  const runtime=await getCorporateVpn().prepareRuntime();
  SystemProxy.setCorporateRouting(runtime.profiles.length>0);
  applyCorporateConfig(config,runtime);
});
SingBoxManager.getInstance().on('configured', config => {
  if (quitState !== 'running') return;
  care.configured(config);
  const db = Database.getInstance();
  const node = db.getNodes().find(n => n.id === db.getActiveNodeId());
  const settings = db.getSettings();
  const route = settings.routingMode === 'direct' || !node ? '本机直连' :
    node.name + ' · ' + node.type + ' · ' + node.server + ':' + node.port + ' · ID=' + node.id;
  LogManager.getInstance().detail('核心配置生效 · PID=' + SingBoxManager.getInstance().getPid() +
    ' · 公网出口=' + route + ' · 路由模式=' + settings.routingMode + ' · DNS=' + db.liveRouting.dns.mode + ' · 日志级别=' + config.log?.level +
    ' · 监听=' + (config.inbounds ?? []).map((i: any) => i.type + (i.listen_port ? ' ' + i.listen + ':' + i.listen_port : '')).join(', '),
    'info', 'core');
  liveMixedPort = config.inbounds?.find((i: any) => i.type === 'mixed')?.listen_port;
  getCorporateVpn().publicCoreStarted(getCorporateVpn().policy.runtime());
  recovery.start();
  void proxyLifecycle.configured(config).then(syncProxyCheck, syncProxyCheck);
});
SingBoxManager.getInstance().on('stateChange', (state) => {
  if (quitState !== 'running') return;
  if(!recovery.restarting){
    if(state==='crashed'&&!lastCoreStartHadTun)recovery.crashed();
    else if(state!=='running')recovery.stop();
  }
  care.state(state);
  if (state !== 'running') liveMixedPort = undefined;
  if (state === 'stopped') {
    const db = Database.getInstance();
    if (db.pendingAreas.length) routingHistory.remember(db.publicPolicy(true),db.publicPolicy());
    db.releaseRouting();
    care.finish('reset');
  }
  trafficSampler = state === 'running' ? new TrafficSampler() : undefined;
  if (['stopped','crashed','error'].includes(state)) {
    // Explicit stops already disconnected above; every other terminal state
    // must retain company guards, including an unexpected exit with code 0.
    existingCorporateVpn()?.publicCoreStopped(true);
    proxyLifecycle.unavailable().catch(() => {});
  }
  if (state === 'stopping') proxyLifecycle.invalidate();
  mainWindow?.webContents.send('core:stateChange', state);
  if (state === 'crashed') {
    // TUN 模式启动初期(30s 内)异常退出:多为网卡设备/路由的清理竞态,
    // 延迟自动重连一次即可恢复;用户已在等重试(fatal 梯次)时不重复
    if (
      lastCoreStartHadTun &&
      Date.now() - lastCoreStartOkAt < 30_000 &&
      !tunCrashReconnectTimer &&
      !tunFatalRetryTimer
    ) {
      LogManager.getInstance().addLog(
        'warn',
        'TUN 模式启动初期核心异常退出,12 秒后自动重连(无需手动操作)',
        'core'
      );
      tunCrashReconnectTimer = setTimeout(() => {
        tunCrashReconnectTimer = null;
        handleCoreStart({ userInitiated: true }).catch(() => {});
      }, 12_000);
    }
    return;
  }
  // 核心成功运行或正在停止:待执行的自动重连已无意义(用户操作覆盖/已恢复)
  if (state === 'running' || state === 'stopping') {
    cancelTunAutoRecovery(state === 'running' ? '核心已成功运行' : '核心正在停止');
  }
});

}

// Nodes
// 渲染层全部走定向操作;主进程变更后广播 nodes:changed,渲染层订阅刷新。
// 字段补丁不触发托盘重建(托盘只展示名称/类型,补丁不触及);增/删/整体替换才更新托盘。
ipcMain.handle('nodes:getAll', () => Database.getInstance().getNodes());
ipcMain.handle('nodes:updateFields', (_, id, patch, expected) => {
  const ok = Database.getInstance().updateNodeFields(id, patch, expected);
  if (ok) broadcastNodesChanged();
  return ok;
});
ipcMain.handle('nodes:bulkUpdateFields', (_, patches) => {
  const applied = Database.getInstance().bulkUpdateNodeFields(patches);
  if (applied > 0) broadcastNodesChanged();
  return applied;
});
ipcMain.handle('nodes:updateFull', async (_, node: ProxyNode, opened: ProxyNode, allowReload?: boolean) => {
  const db = Database.getInstance();
  const nodes = db.getNodes();
  const previous = nodes.find(n => n.id === node.id);
  if (!previous || !opened || opened.name !== previous.name || !sameNodeConfig(previous, opened)) return 'changed';
  if (node.protocolFallbackId && !nodes.some(n => n.id === node.protocolFallbackId && canPairUdp(node, n))) return 'invalidPair';
  if (nodes.some(n => n.protocolFallbackId === node.id && !canPairUdp(n, node))) return 'inUse';
  const state = SingBoxManager.getInstance().getState();
  if (state === 'starting' || state === 'stopping') return false;
  const reload = state === 'running' && !sameNodeConfig(previous, node) &&
    affectsLiveExit(node.id, nodes, db.getSettings().routingMode === 'direct' ? '' : db.getActiveNodeId(), db.liveRouting.sites);
  if (reload && !allowReload) return 'confirm';
  if (reload) {
    const plan = await ProxySelectionService.prepareReload({edited: node});
    if (!plan) return 'invalidConfig';
    if (!plan.current()) return 'changed';
  }
  // A measurement or favorite change can arrive while the editor is open.
  const latest = db.getNodes().find(n => n.id === node.id)!;
  const { starred, ping, httpLatency, downloadSpeed, trafficUp, trafficDown, lastTested } = latest;
  // Keep the history on a rename, but never attach it to a different proxy.
  const measurements = sameNodeConfig(latest, node) ? { ping, httpLatency, downloadSpeed, lastTested } :
    { ping: undefined, httpLatency: undefined, downloadSpeed: undefined, lastTested: undefined };
  const ok = db.updateNode({ ...node, starred, trafficUp, trafficDown, ...measurements });
  if (!ok) return false;
  TrayManager.getInstance().updateMenu();
  broadcastNodesChanged();
  return reload ? handleCoreStart() : true;
});
ipcMain.handle('nodes:add', async (_, node) => {
  const db = Database.getInstance();
  const prevActiveId = db.getActiveNodeId();
  db.addNode(node);
  await syncActiveNodeAfterNodesReplaced(prevActiveId);
  TrayManager.getInstance().updateMenu();
  broadcastNodesChanged();
  return true;
});
function publicCoreActive() {
  return ['running', 'starting', 'stopping'].includes(SingBoxManager.getInstance().getState());
}
ipcMain.handle('nodes:inspectRemoval', (_, target: RemovalTarget) =>
  inspectRemoval(Database.getInstance(), publicCoreActive(), target));
ipcMain.handle('nodes:remove', (_, review: RemovalPlan) => {
  const db = Database.getInstance();
  const previous = db.getActiveNodeId();
  const result = removeReviewed(db, publicCoreActive(), review);
  LogManager.getInstance().detail('删除检查 · ' + review?.kind + ' · ID=' + review?.id + ' · 结果=' + result +
    ' · 涉及节点=' + (Array.isArray(review?.nodeIds) ? review.nodeIds.join(',') : '未知'), 'info');
  if (result !== 'removed') return result;
  if (review.source) {
    refresh.invalidate(review.source);
    broadcastSubscriptions();
  }
  TrayManager.getInstance().updateMenu();
  broadcastNodesChanged();
  // Live selections are protected by removeReviewed. A remembered node
  // changing in direct mode must never start or reload the core.
  if (previous !== db.getActiveNodeId()) mainWindow?.webContents.send('node:changed', db.getActiveNodeId());
  return result;
});
ipcMain.handle('nodes:getActiveId', () => Database.getInstance().getActiveNodeId());
async function confirmTrayReload() {
  const core = SingBoxManager.getInstance();
  if (core.getState() !== 'running') return true;
  const pid = core.getPid();
  const impact = await care.inspect(false);
  const current = () => quitState === 'running' && core.getState() === 'running' && core.getPid() === pid;
  if (!current() || (impact.available && !impact.count)) return current();
  const options: Electron.MessageBoxOptions = {
    type:'question', title:'BlueWing Connect', message:'现在重载路由核心？',
    detail: (impact.available ? impact.apps.map(a => a.name).join('、') + ' 有 ' + impact.count + ' 条长连接或大流量连接。'
      : '暂时无法检查活动连接。') + '应用更改可能中断现有连接。',
    buttons:['取消','立即应用'], defaultId:0, cancelId:0, noLink:true,
  };
  const answer = mainWindow?.isVisible() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
  return answer.response === 1 && current();
}
async function selectPublicExit(id?: string, allowReload = false) {
  const res = id === undefined ? await ProxySelectionService.selectDirect(allowReload) :
    await ProxySelectionService.selectNode(id, allowReload);
  if (res.requiresReload) return 'confirm' as const;
  if (res.hotSwitched){care.record('hot-switch');recovery.start();}
  else if(res.success&&!publicCoreActive())recovery.stop();
  mainWindow?.webContents.send('node:changed', Database.getInstance().getActiveNodeId());
  broadcastSettingsChanged();
  return res.success;
}
ipcMain.handle('nodes:setActiveId', (_, id, confirmed, comparison) => {
  if (comparison!==undefined && !qualityTests.accepts(desktopOwner,comparison,id,Database.getInstance().getNodes())) return 'stale';
  return selectPublicExit(id, confirmed === true);
});
ipcMain.handle('nodes:selectDirect', (_, confirmed) => selectPublicExit(undefined, confirmed === true));
ipcMain.handle('nodes:ping', (_, host, port) => TcpPing.ping(host, port));
ipcMain.handle('nodes:batchPing', (_, list) => TcpPing.batchPing(list, 10));

// Subscriptions
function broadcastSubscriptions() {
  if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send('subs:changed', refresh.list());
}

const refresh = new SubscriptionRefresh({
  db: () => Database.getInstance(),
  running: publicCoreActive,
  trace: () => LogManager.getInstance().operation('订阅', 'net'),
  fetch(url, step) {
    const port = SingBoxManager.getInstance().getState() === 'running' ? Database.getInstance().getSettings().mixedPort : undefined;
    return SubscriptionFetcher.fetch(url, port, step);
  },
  changed: broadcastSubscriptions,
  applied(previous) {
    care.record('subscription');
    TrayManager.getInstance().updateMenu();
    broadcastNodesChanged();
    // First download never selects a proxy on behalf of an already running
    // direct session. Removals affecting a live selection require review.
    void syncActiveNodeAfterNodesReplaced(previous).catch(() =>
      LogManager.getInstance().addLog('warn', '订阅更新后未能同步出口，请检查当前线路', 'app'));
  },
});
ipcMain.handle('subs:getAll', () => refresh.list());
ipcMain.handle('subs:upsert', (_, input: Partial<Subscription>) => {
  const db = Database.getInstance();
  const current = db.getSubscriptions();
  const url = subscriptionUrl(input.url?.trim() || '');
  if (!url) throw new Error('订阅地址无效');
  const old = current.find(s => s.id === input.id);
  if (input.id && !old) throw new Error('订阅已删除');
  if (current.some(s => s.id !== input.id && subscriptionUrl(s.url)?.href === url.href)) throw new Error('订阅已存在');
  const changedUrl = old?.url !== url.href;
  const next: Subscription = {
    ...old, id: old?.id || randomUUID(), name: input.name?.trim() || url.hostname, url: url.href,
    autoUpdate: !!input.autoUpdate, updateIntervalHours: Math.min(168,Math.max(1,Math.round(input.updateIntervalHours || 24))),
    nodeCount: old?.nodeCount || 0, lastUpdate: changedUrl ? 0 : old?.lastUpdate || 0,
    status: changedUrl ? 'idle' : old?.status || 'idle', userInfo: changedUrl ? undefined : old?.userInfo,
    errorMessage: changedUrl ? undefined : old?.errorMessage, credentialsUnavailable: false,
  };
  const list = old ? current.map(s => s.id === next.id ? next : s) : current.concat(next);
  db.saveSubscriptions(list);
  if (changedUrl) refresh.invalidate(next.id);
  broadcastSubscriptions();
  return { id: next.id, refresh: changedUrl };
});
function checkSubscriptionAutoUpdates() {
  const due = refresh.list().filter(s => s.autoUpdate && s.url && !s.review &&
    Date.now() - (s.lastUpdate || 0) > (s.updateIntervalHours || 24) * 3600_000);
  void (async () => {
    for (const s of due) {
      if (quitState !== 'running') return;
      const outcome = await refresh.update(s.id).catch(() =>
        LogManager.getInstance().addLog('warn', '未能保存订阅更新，请检查数据目录', 'app'));
      if (outcome === 'review') care.record('review');
    }
  })();
}

ipcMain.handle('subs:update', (_, id, preview?: boolean) => refresh.update(id, preview === true));
ipcMain.handle('subs:resolve', (_, id, token, decision) => refresh.resolve(id, token, decision));

function syncProxyCheck() {
  const s = Database.getInstance().getSettings();
  care.expectProxy(s.systemProxyEnabled && !s.tunEnabled ? liveMixedPort : undefined);
  if (liveMixedPort) void care.checkProxy();
}

ipcMain.handle('care:get', () => care.snapshot());
ipcMain.handle('care:retryNetwork', () =>
  SingBoxManager.getInstance().getState()==='running'&&recovery.request());
ipcMain.handle('care:clear', () => care.clear());
ipcMain.handle('care:mark', () => care.mark());
ipcMain.handle('care:inspect', () => care.inspect());
ipcMain.handle('care:check', async () => {
  await care.checkProxy();
  return care.snapshot().proxy;
});
ipcMain.handle('care:reclaim', async () => {
  const s = Database.getInstance().getSettings();
  if (!liveMixedPort || !s.systemProxyEnabled || s.tunEnabled || quitState !== 'running') return false;
  const port = liveMixedPort;
  care.record('proxy-retry');
  const ok = await proxyLifecycle.configured({ inbounds: [{ type: 'mixed', listen_port: port }] }, true);
  if (!ok || liveMixedPort !== port) return false;
  await care.checkProxy();
  return care.snapshot().proxy.condition === 'ok';
});

function publishRouting() {
  const db = Database.getInstance();
  mainWindow?.webContents.send('rules:changed', db.getRules());
  mainWindow?.webContents.send('apprules:changed', db.getAppRules());
  mainWindow?.webContents.send('dns:changed', db.getDns());
}

let applyingRouting = false;
const routingHistory = new PolicyHistory<PublicPolicy>();

ipcMain.handle('routing:lookup', (_,host) => lookupRules(SingBoxManager.getInstance().executable,host,{
  companies:getCorporateVpn(), wireguard:VpnEngineManager.getInstance().getSplitConfig(),
}));
ipcMain.handle('routing:policy', ():PolicyView => {
  const db=Database.getInstance(), nodes=db.getNodes(), saved=db.publicPolicy();
  const previous=db.pendingAreas.length ? undefined : routingHistory.read(saved);
  return {live:db.publicPolicy(true), saved, previous, hasProxy:nodes.some(n => !n.credentialsUnavailable),
    names:Object.fromEntries(nodes.map(n=>[n.id,n.name]))};
});

ipcMain.handle('routing:undo', async (_, id:string) => {
  const db=Database.getInstance(), state=SingBoxManager.getInstance().getState();
  const current=db.publicPolicy(), previous=routingHistory.read(current);
  if (!previous || previous.id !== id || applyingRouting || db.pendingAreas.length ||
      state === 'starting' || state === 'stopping') return false;
  const ids = new Set(db.getNodes().map(n => n.id));
  if (previous.before.sites.some(r => r.enabled &&
    ((!['proxy','direct','block'].includes(r.outbound) && !ids.has(r.outbound)) ||
      (r.uploadFallbackId && !ids.has(r.uploadFallbackId))))) return false;
  applyingRouting = true;
  try {
    db.replacePolicy(previous.before);
    if (state === 'running' && !await handleCoreStart({applySavedRouting:true})) {
      db.replacePolicy(current);
      return false;
    }
    routingHistory.clear();
    care.record('applied');
    publishRouting();
    broadcastSettingsChanged();
    TrayManager.getInstance().updateMenu();
    return true;
  } catch {
    if (!db.pendingAreas.length) db.replacePolicy(current);
    return false;
  } finally { applyingRouting=false; }
});

async function applySavedRouting(area?: RoutingArea) {
  const db = Database.getInstance();
  const before = db.publicPolicy(true);
  applyingRouting = true;
  try {
    const ok = await handleCoreStart({ applySavedRouting: true });
    if (ok) {
      routingHistory.remember(before,db.publicPolicy());
      care.record('applied', { area });
    }
    return ok;
  } finally {
    applyingRouting = false;
    // The candidate did not pass validation or a higher-priority VPN action
    // superseded the request. Leave the previous runtime and undo available.
    if (db.pendingAreas.length && area) care.defer(db.pendingAreas, { when: 'next' });
  }
}

// Only opt-in public configuration edits enter the hold. VPN resources,
// connection intents, and controller failover always keep their own lifecycle.
async function saveRouting(area: RoutingArea, value: Parameters<Database['saveRouting']>[1], choice?: ApplyChoice) {
  const state = SingBoxManager.getInstance().getState();
  if (applyingRouting || state === 'starting' || state === 'stopping') throw new Error('请等待连接操作完成');
  const db = Database.getInstance();
  const delayed = state === 'running' && (choice?.when === 'next' || choice?.when === 'remind' || choice?.when === 'continue');
  LogManager.getInstance().detail('配置变更 · ' + area + ' · 核心=' + state + ' · 生效方式=' +
    (choice?.when || 'now') + ' · 内容=' + JSON.stringify(value), 'info');
  const before = db.publicPolicy();
  db.saveRouting(area, value, state === 'running');
  if (state === 'running' && !db.pendingAreas.length) {
    // Editing a field back to its running value needs no reload.
    care.finish('discarded');
    return true;
  }
  if (delayed) {
    care.defer(db.pendingAreas, choice);
    return true;
  }
  if (state === 'running') return applySavedRouting(area);
  routingHistory.remember(before,db.publicPolicy());
  care.finish();
  return true;
}

ipcMain.handle('care:pending', async (_, action: 'apply' | 'discard') => {
  const db = Database.getInstance();
  if (applyingRouting || !db.pendingAreas.length || (action !== 'apply' && action !== 'discard')) return false;
  const state = SingBoxManager.getInstance().getState();
  if (state === 'starting' || state === 'stopping') return false;
  if (action === 'discard') {
    const restoreLevel = db.pendingAreas.includes('logLevel');
    db.releaseRouting(true);
    if (restoreLevel) broadcastSettingsChanged();
    care.finish('discarded');
    publishRouting();
    return true;
  }
  if (state === 'running') return applySavedRouting();
  routingHistory.remember(db.publicPolicy(true),db.publicPolicy());
  db.releaseRouting();
  care.finish('applied');
  return true;
});

// Routing & Apps
ipcMain.handle('routing:getRules', () => Database.getInstance().getRules());
ipcMain.handle('routing:saveRules', (_, rules, choice) => saveRouting('sites', rules, choice));
ipcMain.handle('routing:getAppRules', () => Database.getInstance().getAppRules());
ipcMain.handle('routing:saveAppRules', (_, rules, choice) => saveRouting('apps', rules, choice));
ipcMain.handle('routing:chooseApp', async () => {
  if (!mainWindow) return;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择要分流的应用', properties: ['openFile'], filters: linux ? [] : [{name:'Windows 应用',extensions:['exe']}],
  });
  const file = result.filePaths[0];
  if (!result.canceled && file && linux) {
    try {
      await fs.promises.access(file, fs.constants.X_OK);
      if ((await fs.promises.stat(file)).isFile()) return path.basename(await fs.promises.realpath(file));
    } catch { /* permission changed after selection */ }
  } else if (!result.canceled && file && path.extname(file).toLowerCase() === '.exe') return path.basename(file);
});
ipcMain.handle('routing:getRunningApps', () => ProcessScanner.getRunningProcesses());
ipcMain.handle('routing:identifyApps', (_, names: string[]) => ProcessScanner.describe(names, async file => {
  const image = await app.getFileIcon(file, { size: 'normal' });
  return image.isEmpty() ? '' : image.toDataURL();
}));
ipcMain.handle('rules:updateRuleSets', async () => {
  const core = SingBoxManager.getInstance();
  const pid = core.getPid();
  const res = await RuleSetUpdater.updateAll();
  // Downloads can outlive the connection they started on. Never restart a
  // stopped/replaced core or cut a long transfer just to load data files.
  if (res.updated.length && core.getState() === 'running') {
    const impact = await care.inspect(false);
    if (pid && impact.available && !impact.count && !impact.pending.length && pid === core.getPid() &&
        core.getState() === 'running' && !applyingRouting) {
      return { ...res, load: await handleCoreStart() ? 'applied' : 'failed' };
    }
    LogManager.getInstance().detail('规则集已更新，等待下次加载 · ' + res.updated.join(', '), 'info');
  }
  return { ...res, load: 'next' };
});

// DNS
ipcMain.handle('dns:get', () => Database.getInstance().getDns());
ipcMain.handle('dns:save', (_, dns, choice) => saveRouting('dns', dns, choice));
ipcMain.handle('dns:testResolve', async (_, domain: string) => {
  const start = Date.now();
  try {
    const addresses = await dns.promises.resolve4(domain);
    const duration = Date.now() - start;
    return {
      success: true,
      ip: addresses[0] || '无返回记录',
      allIps: addresses,
      latency: duration,
    };
  } catch (e: any) {
    try {
      const res = await dns.promises.lookup(domain);
      const duration = Date.now() - start;
      return {
        success: true,
        ip: res.address,
        allIps: [res.address],
        latency: duration,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err.message || '域名解析失败',
        latency: Date.now() - start,
      };
    }
  }
});

// A public probe reads the effective routing snapshot, never pending changes.
function publicTestContext() {
    const db = Database.getInstance(), core = SingBoxManager.getInstance();
    const { sites, dns } = db.liveRouting;
    const settings = db.getSettings();
    const tunEnabled = settings.tunEnabled && core.getState() === 'running' && !core.wasTunStrippedLastStart();
    return {
      binary: core.executable, selected: db.getActiveNodeId(), nodes: db.getNodes(),
      routing: () => ({ settings: { ...settings, tunEnabled }, dns, rules: sites }),
      companies: getCorporateVpn(), wireguard: VpnEngineManager.getInstance().getSplitConfig(),
      health: core.getRuleHealth(),
    };
}
ipcMain.handle('quality:start', (_,input) => qualityTests.start(desktopOwner,input,publicTestContext()));
ipcMain.handle('quality:read', (_,id) => qualityTests.read(desktopOwner,id));
ipcMain.handle('quality:cancel', (_,id) => qualityTests.read(desktopOwner,id,true));
ipcMain.handle('website:start', (_, input) => {
  try {
    return websites.start(desktopOwner, input, publicTestContext());
  } catch (error) {
    if (error instanceof WebsiteError) throw error;
    throw Error('无法读取实测配置，请检查节点、DNS 和分流规则。');
  }
});
ipcMain.handle('website:read', (_, id) => websites.read(desktopOwner, id));
ipcMain.handle('website:cancel', (_, id) => websites.read(desktopOwner, id, true));

// Speed tests must describe the node currently saved by the user, even
// when a subscription refresh or an edit has deferred the next core reload.
function speedProbe(nodeId?: string) {
  const db = Database.getInstance(), core = SingBoxManager.getInstance();
  const settings = db.getSettings(), pid = core.getPid();
  const check = () => {
    if (!nodeId) return;
    if (core.getState() !== 'running' || pid !== core.getPid()) return '代理已断开或重启，请连接后重新测速';
    if (settings.clashApiEnabled === false) return '核心 API 已关闭，无法通过指定节点测速';
    const nodes = db.getNodes(), node = nodes.find(n => n.id === nodeId);
    if (!node || node.credentialsUnavailable) return '节点不存在或凭据不可用';
    if (!core.hasCurrentNode(node, nodes)) return '节点配置尚未生效，重连公网代理后再测';
  };
  return { settings, check };
}
ipcMain.handle('speedtest:latency', async (_, url, nodeId) => {
  const { settings, check } = speedProbe(nodeId);
  const result = check() || await SpeedTestRunner.testLatency(
    url || settings.testUrl || undefined, settings.testTimeoutMs || 5000,
    settings.mixedPort, nodeId, settings.clashApiPort || 9090
  );
  const reason = typeof result === 'string' ? result : check();
  return reason ? { latency: -1, via: 'unavailable', reason } : result;
});
ipcMain.handle('speedtest:download', async (_, url, nodeId) => {
  const { settings, check } = speedProbe(nodeId);
  const result = check() || await SpeedTestRunner.testDownload(
    url || undefined, 4, settings.mixedPort, nodeId, settings.clashApiPort || 9090
  );
  const unavailable = typeof result === 'string' ? result : check();
  return unavailable ? { unavailable } : result;
});
ipcMain.handle('speedtest:upload', async (_, ids: string[]) => {
  const db = Database.getInstance();
  const core = SingBoxManager.getInstance();
  const settings = db.getSettings();
  const nodes = db.getNodes();
  if (core.getState() !== 'running' || settings.clashApiEnabled === false ||
      !Array.isArray(ids) || !ids.length || ids.length > 2 || new Set(ids).size !== ids.length ||
      !ids.every(id => typeof id === 'string' && nodes.some(n => n.id === id && canBackUpUpload(n, '')))) return [];
  const controller = new AbortController();
  const cancel = () => controller.abort();
  core.once('stateChange', cancel);
  try {
    const results: number[] = [];
    for (const id of ids) {
      if (controller.signal.aborted) return [];
      results.push(await SpeedTestRunner.checkUpload(id, settings.clashApiPort || 9090,
        (settings.mixedPort || 2080) + 1, controller.signal));
    }
    return controller.signal.aborted ? [] : results;
  } finally {
    core.off('stateChange', cancel);
  }
});
ipcMain.handle('speedtest:cancel', (_, nodeId) => SpeedTestRunner.cancel(nodeId));

// WebDAV
ipcMain.handle('webdav:test', async (_, cfg) => {
  return WebDAVSyncService.testConnection(cfg);
});
ipcMain.handle('webdav:backup', async () => {
  const res = await WebDAVSyncService.backup();
  if (!res.success) {
    throw new Error(res.message);
  }
  return true;
});
ipcMain.handle('webdav:restore', async () => {
  const res = await runBackupImport(prepare => WebDAVSyncService.restore(undefined, undefined, prepare));
  if (!res.success) {
    throw new Error(res.message);
  }
  return true;
});

// Backup
ipcMain.handle('backup:reviewTransfer', (_, target) => BackupService.reviewTransfer(target));
ipcMain.handle('backup:saveFile', async (_, kind: 'transfer' | 'local', target, revision) => {
  if (!mainWindow || (kind !== 'transfer' && kind !== 'local')) return false;
  const trace = LogManager.getInstance().operation('导入');
  const local = kind === 'local';
  const extension = local ? 'bluewingbackup' : 'json';
  const label = local ? '本机备份' : '节点与订阅';
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: '保存' + label, defaultPath: 'BlueWing-' + label + '-' + new Date().toISOString().slice(0,10) + '.' + extension,
    filters: [{ name: label, extensions: [extension] }],
  });
  if (canceled || !filePath) return false;
  const tmp = filePath + '.' + trace.attempt + '.tmp';
  try {
    const content = local ? await BackupService.exportWindowsBackup(undefined, { local: true }) : BackupService.transferFile(target,revision);
    await fs.promises.writeFile(tmp, content, { flag: 'wx', mode: 0o600 });
    await fs.promises.rename(tmp, filePath);
    trace.step(label + '已保存 · ' + Buffer.byteLength(content) + ' 字节');
    return true;
  } catch {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    trace.step(label + '保存失败', 'error');
    throw new Error(label + '保存失败');
  }
});
ipcMain.handle('backup:export', (_, categories, passphrase) => BackupService.exportWindowsBackup(categories, { passphrase }));
ipcMain.handle('backup:previewImport', (_, content, categories, passphrase) => BackupService.previewImport(content, categories, passphrase));
ipcMain.handle('backup:importWithTransaction', (_, content, categories, mode, passphrase) =>
  runBackupImport(prepare => BackupService.importWithTransaction(content, categories, mode, passphrase, prepare))
);
ipcMain.handle('backup:createLocalBackup', () => BackupService.createLocalBackup());
ipcMain.handle('backup:restoreLocalBackup', () =>
  runBackupImport(prepare => BackupService.restoreLocalBackup(prepare))
);
ipcMain.handle('backup:getLatestLocalBackupInfo', () => BackupService.getLatestLocalBackupInfo());
ipcMain.handle('backup:import', (_, content) =>
  runBackupImport(prepare =>
    BackupService.importWithTransaction(content, { profiles: true, rules: true, settings: true }, 'merge', undefined, prepare)
  )
);
function quickImport(text: string, decision?: 'review' | import('../types').ImportDecision) {
  const db = Database.getInstance();
  const trace = LogManager.getInstance().operation('导入');
  const previous = db.getActiveNodeId();
  const result = BackupService.quickImport(text, trace, decision);
  if (result.state === 'done') {
    const { counts } = result;
    if (counts.corporateVpn) existingCorporateVpn()?.reloadProfiles();
    if (counts.nodes || result.repaired) {
      TrayManager.getInstance().updateMenu();
      broadcastNodesChanged();
      if (previous !== db.getActiveNodeId()) mainWindow?.webContents.send('node:changed', db.getActiveNodeId());
    }
    if (counts.groups || (counts.nodes && db.getSubscriptions().length)) broadcastSubscriptions();
    if (counts.rules) mainWindow?.webContents.send('rules:changed', db.getRules());
    if (counts.appRules) mainWindow?.webContents.send('apprules:changed', db.getAppRules());
  }
  return result;
}
ipcMain.handle('backup:quickImport', (_, text, decision) => quickImport(text, decision));
ipcMain.handle('sync:generate', (_, scope) => {
  try { return BackupService.generateCode(scope); }
  catch (err) { return {error:err instanceof SyncError ? err.message : '生成失败，请检查本机节点与订阅。'}; }
});
ipcMain.handle('sync:receive', (_, packet, choice) => {
  const db = Database.getInstance(), previous = db.getActiveNodeId();
  try {
    const review = BackupService.receiveCode(packet,choice);
    if (review.state === 'done') {
      TrayManager.getInstance().updateMenu();
      broadcastNodesChanged();
      broadcastSubscriptions();
      if (previous !== db.getActiveNodeId()) mainWindow?.webContents.send('node:changed', db.getActiveNodeId());
      LogManager.getInstance().operation('导入').step('扫码同步完成 · 新增 ' + review.added.length + ' · 冲突 ' + review.conflicts.length);
    }
    return review;
  } catch (err) { return {error:err instanceof SyncError ? err.message : '同步失败，请检查本机配置和存储权限。'}; }
});
ipcMain.handle('backup:importLinks', (_, text) => {
  const before = Database.getInstance().getNodes().length;
  const result = quickImport(text);
  return result.state === 'done' ? Database.getInstance().getNodes().slice(before) : [];
});

// Settings
ipcMain.handle('settings:get', () => Database.getInstance().getSettings());
ipcMain.handle('settings:credentialStatus', () => Database.getInstance().credentialStatus());
ipcMain.handle('settings:save', (_, s: Partial<AppSettings>, choice?: ApplyChoice) => {
  if (s.logLevel !== undefined && Object.keys(s).length === 1) return saveRouting('logLevel', s.logLevel, choice);
  return saveSettings(s);
});
async function saveSettings(s: Partial<AppSettings>) {
  if (linux && (s.tunEnabled || s.startOnBoot || s.closeToTray || s.startMinimized))
    throw new Error('Linux 暂不支持这项系统设置');
  if (linux && s.systemProxyEnabled && !systemProxyAvailable())
    throw new Error('当前桌面不支持自动设置代理，请使用首页显示的本机代理地址');
  const db = Database.getInstance();
  const prevSettings = { ...db.getSettings() };
  const policyEdit = s.routingMode !== undefined || s.adaptivePublicRouting !== undefined;
  if (policyEdit && applyingRouting) throw new Error('请等待分流更改完成');
  const previousPolicy = policyEdit ? db.publicPolicy() : undefined;

  // TUN↔系统代理互斥联动(二选一):用户切换开关的这次保存,落库前归一化另一侧,
  // 后续既有的 proxyChanged/coreConfigChanged 分支自然完成注册表开关与核心重载;
  // 核心重载路径不经过此处,不会触碰开关(与连接意图保护同一约束)。
  let linkageApplied = false;
  // 非管理员下开 TUN:还原本次开关并通过事件让渲染层弹自定义引导弹窗
  // (TUN 不可能生效,静默剥除+代理回退的三步舞曾让用户看到"系统代理怎么又开了");
  // 用户确认提权走 tun:enableElevated(落库+联动+提权重启),取消则现状不变
  let tunElevationRequired = false;
  if (s.tunEnabled !== undefined && s.tunEnabled !== prevSettings.tunEnabled) {
    if (s.tunEnabled && !SingBoxManager.getInstance().isAdmin()) {
      tunElevationRequired = true;
      s.tunEnabled = prevSettings.tunEnabled; // 还原开关;渲染层乐观状态靠广播纠正
    }
    if (s.tunEnabled !== prevSettings.tunEnabled) {
      const patch = TakeoverLinkage.exclusivityPatch(
        prevSettings,
        {
          tunEnabled: s.tunEnabled,
          systemProxyEnabled: s.systemProxyEnabled ?? prevSettings.systemProxyEnabled,
        },
        SingBoxManager.getInstance().getState() === 'running'
      );
      if (patch) {
        Object.assign(s, patch);
        linkageApplied = true;
        LogManager.getInstance().addLog(
          'info',
          patch.systemProxyEnabled === false
            ? 'TUN 已开启,系统代理已联动关闭(TUN 全量接管流量)'
            : 'TUN 已关闭,系统代理已联动开启',
          'app'
        );
      }
    }
  }
  // 反向联动(单选语义另一半):TUN 开着时用户开系统代理 → 联动关 TUN
  if (s.systemProxyEnabled !== undefined && s.systemProxyEnabled !== prevSettings.systemProxyEnabled) {
    const patch = TakeoverLinkage.proxyTogglePatch(prevSettings, {
      tunEnabled: s.tunEnabled ?? prevSettings.tunEnabled,
      systemProxyEnabled: s.systemProxyEnabled,
    });
    if (patch) {
      Object.assign(s, patch);
      linkageApplied = true;
      LogManager.getInstance().addLog(
        'info',
        '系统代理已开启,TUN 已联动关闭(二选一)',
        'app'
      );
    }
  }

  db.saveSettings(s);
  const currentSettings = db.getSettings();

  // 联动或还原改写了渲染层未提交的字段(其本地乐观状态已过期),回推全量设置纠正
  if (tunElevationRequired || linkageApplied || (s.tunEnabled !== undefined && s.tunEnabled !== prevSettings.tunEnabled)) {
    broadcastSettingsChanged();
  }

  // 非管理员开 TUN 被拦截:通知渲染层弹自定义提权引导弹窗(设置页/Dashboard 的
  // 正常路径会在保存前预检直接弹窗,此处兜底覆盖绕过预检的路径)
  if (tunElevationRequired) {
    mainWindow?.webContents.send('tun:elevation-required');
  }

  // 1. Windows Startup
  if (!linux && s.startOnBoot !== undefined) {
    try {
      app.setLoginItemSettings({
        openAtLogin: !!s.startOnBoot,
        path: process.execPath,
      });
    } catch (e) {
      db.saveSettings({startOnBoot: prevSettings.startOnBoot});
      broadcastSettingsChanged();
      LogManager.getInstance().addLog('error', '设置开机启动失败 ' + String(e), 'app');
      throw e;
    }
  }

  const core = SingBoxManager.getInstance();
  let applied = true;
  const valueChanged = (keys: (keyof AppSettings)[]) =>
    keys.some(k => s[k] !== undefined && s[k] !== prevSettings[k]);
  const proxyChanged = valueChanged(['systemProxyEnabled', 'mixedPort', 'systemProxyBypassLan']);
  const coreConfigChanged = settingsReload(prevSettings, s);
  // A new core will synchronize WinINet itself. Never write the old port
  // just before a restart, or restart for a plain system proxy toggle.
  if (proxyChanged && !currentSettings.systemProxyEnabled) {
    care.expectProxy();
    applied = await SystemProxy.disable();
  }
  if (core.getState() === 'running' && coreConfigChanged) {
    applied = await handleCoreStart();
  } else if (proxyChanged && currentSettings.systemProxyEnabled) {
    if (core.getState() === 'running' && liveMixedPort) {
      applied = await proxyLifecycle.configured({ inbounds: [{ type: 'mixed', listen_port: liveMixedPort }] }, true);
      syncProxyCheck();
    } else if (valueChanged(['systemProxyEnabled'])) applied = await handleCoreStart();
  }

  TrayManager.getInstance().updateMenu();
  if (previousPolicy && applied) routingHistory.remember(previousPolicy,db.publicPolicy());
  return applied;
}

ipcMain.handle('settings:resetDefaults', async () => {
  const db = Database.getInstance();
  const resetLevel = db.pendingAreas.includes('logLevel');
  const newSettings = db.resetSettings();
  if (resetLevel) {
    if (db.pendingAreas.length) care.defer(db.pendingAreas, { when: 'continue' });
    else care.finish('discarded');
  }
  if (!linux) app.setLoginItemSettings({ openAtLogin: newSettings.startOnBoot, path: process.execPath });
  broadcastSettingsChanged();
  const core = SingBoxManager.getInstance();
  if (core.getState() === 'running') {
    await handleCoreStart();
  }
  TrayManager.getInstance().updateMenu();
  return newSettings;
});
