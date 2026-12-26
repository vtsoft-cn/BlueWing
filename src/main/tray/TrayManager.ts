import { linux, systemProxyAvailable } from '../system/Desktop';
import { ThemeIcon, windowPalette, traySizes } from './ThemeIcon';
import { Tray, Menu, nativeImage, nativeTheme, NativeImage, BrowserWindow, app } from 'electron';
import { Database } from '../db/Database';
import { SingBoxManager } from '../core/SingBoxManager';
import type { AppSettings } from '../../types';
import { resourcePath, trayIconPath } from '../branding';

interface TrayActions {
  connect(enabled: boolean): Promise<boolean>;
  select(id?: string): Promise<boolean>;
  settings(change: Partial<AppSettings>): Promise<boolean>;
}

export class TrayManager {
  private actions?: TrayActions;
  private static instance: TrayManager;
  private tray: Tray | null = null;
  private mainWindow: BrowserWindow | null = null;

  private readonly icons=new ThemeIcon();
  private readonly handleTheme=()=>this.updateMenu();
  private constructor() {}

  public static getInstance(): TrayManager {
    if (!TrayManager.instance) {
      TrayManager.instance = new TrayManager();
    }
    return TrayManager.instance;
  }

  private getTrayIcon(): NativeImage {
    // 初始未连接代理 → off;找不到时回退应用主图标
    const p = trayIconPath(false) ?? resourcePath('ico.ico');
    if (p) {
      try {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) {
          return traySizes(img);
        }
      } catch {}
    }
    return nativeImage.createEmpty();
  }

  public init(window: BrowserWindow, actions: TrayActions): void {
    this.actions = actions;
    this.mainWindow = window;

    const icon = this.getTrayIcon();
    this.tray = new Tray(icon);
    this.icons.reset();
    nativeTheme.on('updated', this.handleTheme);
    this.tray.setToolTip('青翼连接 BlueWing Connect - 未连接');

    this.tray.on('click', () => {
      this.toggleWindow();
    });

    this.updateMenu();
  }

  public toggleWindow(): void {
    if (!this.mainWindow) return;
    if (this.mainWindow.isVisible()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore();
        this.mainWindow.focus();
      } else if (this.mainWindow.isFocused()) {
        this.mainWindow.hide();
      } else {
        this.mainWindow.focus();
      }
    } else {
      this.showFromTray();
    }
  }

  /** 从托盘恢复窗口:关闭进托盘时已摘除任务栏按钮,显示前挂回,避免窗口无任务栏入口 */
  public showFromTray(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    if (this.mainWindow.isMinimized()) this.mainWindow.restore();
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.show();
    this.mainWindow.focus();
  }

  public updateMenu(): void {
    if (!this.tray) return;

    const tray = this.tray;
    const actions = this.actions;
    if (!actions) return;
    const run = (action: () => Promise<boolean>) => async () => {
      if (this.tray !== tray) return;
      try { await action(); }
      catch { this.showFromTray(); }
      finally { this.updateMenu(); }
    };
    const db = Database.getInstance();
    const core = SingBoxManager.getInstance();
    const nodes = db.getNodes();
    const activeNodeId = db.getActiveNodeId();
    const activeNode = nodes.find((n) => n.id === activeNodeId) || nodes[0];
    const settings = db.getSettings();
    const isRunning = core.getState() === 'running';

    this.tray.setToolTip(
      isRunning
        ? `青翼连接 BlueWing Connect - 已连接: ${settings.routingMode === 'direct' || !activeNode ? '本机直连' : activeNode.name}`
        : '青翼连接 BlueWing Connect - 未连接'
    );

    // 托盘图标:任一接管方式生效即视为开启(系统代理与 TUN 互斥二选一,
    // 只看 systemProxyEnabled 会在 TUN 模式下误显"未开启"图标)
    const proxyOn = isRunning && (settings.systemProxyEnabled || settings.tunEnabled);
    try {
      const palette=windowPalette(settings,nativeTheme.shouldUseDarkColors);
      this.icons.update(palette.icon,proxyOn,(windowIcon,trayIcon)=>{
        tray.setImage(trayIcon);
        if(this.mainWindow&&!this.mainWindow.isDestroyed())this.mainWindow.setIcon(windowIcon);
      });
    } catch {
      // The menu must remain usable if Windows cannot replace an icon.
      const fallback=trayIconPath(proxyOn);
      if(fallback&&!tray.isDestroyed())tray.setImage(fallback);
    }

    const contextMenu = Menu.buildFromTemplate([
      {
        label: `青翼连接 BlueWing Connect v${app.getVersion()} (${isRunning ? '● 已连接' : '○ 未连接'})`,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: isRunning ? '断开连接' : '立即连接',
        enabled: !['starting', 'stopping'].includes(core.getState()),
        click: run(() => actions.connect(!isRunning)),
      },
      {
        label: `网络出口: ${settings.routingMode === 'direct' || !activeNode ? '本机直连' : activeNode.name}`,
        submenu: [{
          label: '本机直连（无需节点）',
          type: 'radio' as const,
          checked: settings.routingMode === 'direct' || nodes.length === 0,
          click: run(() => actions.select()),
        }, ...nodes.map((n) => ({
          label: `${n.name} (${n.type.toUpperCase()})`,
          type: 'radio' as const,
          checked: settings.routingMode !== 'direct' && n.id === activeNodeId,
          click: run(() => actions.select(n.id)),
        }))],
      },
      { type: 'separator' },
      {
        label: '系统代理',
        visible: systemProxyAvailable(),
        type: 'checkbox',
        checked: settings.systemProxyEnabled,
        click: run(() => actions.settings({ systemProxyEnabled: !settings.systemProxyEnabled })),
      },
      {
        label: 'TUN 模式 (虚拟网卡)',
        visible: !linux,
        type: 'checkbox',
        checked: settings.tunEnabled,
        click: run(() => {
          if (!settings.tunEnabled && !core.isAdmin()) this.showFromTray();
          return actions.settings({ tunEnabled: !settings.tunEnabled });
        }),
      },
      { type: 'separator' },
      {
        label: '打开主界面',
        click: () => {
          this.showFromTray();
        },
      },
      {
        label: '退出 青翼连接',
        click: () => app.quit(),
      },
    ]);

    this.tray.setContextMenu(contextMenu);
  }

  public destroy(): void {
    this.actions = undefined;
    nativeTheme.removeListener('updated',this.handleTheme);
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
