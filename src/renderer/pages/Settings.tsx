import { linux, proxyAvailable, proxyLabel } from '../platform';
import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Code2, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import type { AppSettings } from '../../types';
import { ModalCloseX, ModalShell, useModalClose } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { confirmDialog } from '../components/ConfirmDialog';
import { Select } from '../components/Select';
import { toast } from '../components/Toast';
import { Row, Toggle, SettingField } from '../components/Preferences';

type Category = 'general' | 'proxy' | 'tun' | 'core';
interface SettingsProps {
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  coreVersion: string;
  onRequestTunElevation: () => void;
  onRouting?: () => void;
  activeCategory?: Category;
}

function LiveConfig({ config, className = '' }: {config:string; className?:string}) {
  const close = useModalClose();
  const [copied,setCopied] = useState(false);
  return <section role="dialog" aria-modal="true" aria-label="运行配置" className={'bw-card bw-live-config ' + className}>
    <header><h3>路由核心运行配置</h3>
      <button className="bw-link" onClick={async()=>{
        try { await navigator.clipboard.writeText(config); setCopied(true); }
        catch { toast.error('复制失败，请手动选择所需内容'); }
      }}>{copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? '已复制' : '复制 JSON'}</button>
      <ModalCloseX autoFocus onClick={close}/></header>
    <pre>{config}</pre>
  </section>;
}

export function Settings({settings: s, onUpdateSettings: apply, coreVersion, onRequestTunElevation, activeCategory, onRouting}: SettingsProps) {
  const [config,setConfig] = useState<string>();
  const [admin,setAdmin] = useState(false);
  const [flushing,setFlushing] = useState(false);

  useEffect(() => {
    if (activeCategory === 'tun') window.electronAPI?.system?.isAdmin?.().then(setAdmin).catch(()=>{});
  },[activeCategory]);

  async function defaults() {
    if (!await confirmDialog({title:'恢复默认设置', message:linux ? '将重置偏好、代理和云备份设置。当前连接可能短暂中断。' : '将重置偏好、系统代理、TUN 和云备份设置。当前连接可能短暂中断。', danger:true})) return;
    try {
      await window.electronAPI.settings.resetDefaults();
      toast.success('已恢复默认设置');
    } catch { toast.error('未能恢复默认设置，请查看日志'); }
  }
  async function inspect() {
    try {
      const json = await window.electronAPI.core.getLiveConfig();
      if (!json || json.trim() === '{}') toast.info('路由核心尚未运行');
      else setConfig(json);
    } catch { toast.error('暂时无法读取运行配置'); }
  }
  async function flush() {
    setFlushing(true);
    try { toast.info((await window.electronAPI.system.flushDns()).message); }
    catch { toast.error('无法刷新系统 DNS 缓存'); }
    finally { setFlushing(false); }
  }
  if (!activeCategory) return null;
  return <section className="bw-preferences" key={activeCategory}>
    {activeCategory === 'general' && <div className="bw-card">
      <h3>启动与关闭</h3>
      {!linux && <><Toggle name="开机自动启动" help="登录 Windows 时启动 BlueWing"
        checked={s.startOnBoot} update={startOnBoot=>apply({startOnBoot})}/>
      <Toggle name="启动时最小化" help="启动后直接进入系统托盘"
        checked={s.startMinimized} update={startMinimized=>apply({startMinimized})}/></>}
      <Toggle name="启动后自动连接代理" help="使用上次选择的公网出口"
        checked={s.autoConnectOnLaunch} update={autoConnectOnLaunch=>apply({autoConnectOnLaunch})}/>
      {!linux && <Toggle name="关闭时收起到托盘" help="点击窗口关闭按钮后，继续在后台运行"
        checked={s.closeToTray} update={closeToTray=>apply({closeToTray})}/>}
    </div>}
    {activeCategory === 'proxy' && <div className="bw-card">
      <h3>系统代理</h3>
      {proxyAvailable ? <Toggle name="使用系统代理" help={'让遵循 ' + proxyLabel + ' 代理设置的应用通过 BlueWing 连接'}
        checked={s.systemProxyEnabled} update={systemProxyEnabled=>apply({systemProxyEnabled})}/> :
        <p>当前桌面未提供 GNOME 代理服务。启动后，在应用中将 HTTP 或 SOCKS5 代理设为 127.0.0.1:{s.mixedPort}。</p>}
      <Row name="本地监听端口" help="HTTP 和 SOCKS5 共用端口，相邻的下一个端口用于测速">
        <SettingField name="本地监听端口" value={s.mixedPort} range={[1,65534]}
          validate={v=>[Number(v),Number(v)+1].includes(s.clashApiPort)?'端口与流量统计冲突':undefined}
          commit={v=>apply({mixedPort:Number(v)})}/>
      </Row>
      <Toggle name="允许局域网连接" help="在所有网络接口上监听，允许其他设备使用本机代理"
        checked={s.allowLan} update={allowLan=>apply({allowLan})}/>
      {onRouting && <Row name="局域网与网站排除" help="调整局域网直连，或添加 *.example.com 和 192.168.* 等规则">
        <button className="bw-link" onClick={onRouting}>网站分流<ArrowUpRight size={15}/></button>
      </Row>}
    </div>}
    {!linux && activeCategory === 'tun' && <div className="bw-card">
      <h3>TUN 虚拟网卡</h3>
      <Toggle name="启用 TUN" help={admin ? '接管未使用系统代理的应用，开启后将关闭系统代理' : '开启需要管理员权限，系统代理不受影响'}
        checked={s.tunEnabled} update={tunEnabled=>tunEnabled && !admin ? onRequestTunElevation() : apply({tunEnabled})}/>
      <Row name="协议栈" help="决定虚拟网卡处理网络连接的方式">
        <Select ariaLabel="协议栈" value={s.tunStack || 'native'} onChange={v=>apply({tunStack:v as AppSettings['tunStack']})}
          options={[{value:'native',label:'自动'},{value:'system',label:'System'},{value:'gvisor',label:'gVisor'},{value:'mixed',label:'Mixed'}]}/>
      </Row>
      <Row name="最大传输单元" help="虚拟网卡单个数据包的大小，单位为字节">
        <SettingField name="MTU" value={s.tunMtu} range={[s.tunIPv6 ? 1280 : 576,65535]} commit={v=>apply({tunMtu:Number(v)})}/>
      </Row>
      <Toggle name="独立端点 NAT" help="不同目标可复用同一个 UDP 端口映射"
        checked={s.tunEndpointIndependentNat !== false} update={tunEndpointIndependentNat=>apply({tunEndpointIndependentNat})}/>
      <Toggle name="自动设置路由" help="自动将系统流量引导到虚拟网卡"
        checked={s.tunAutoRoute !== false} update={tunAutoRoute=>apply({tunAutoRoute})}/>
      <Toggle name="严格路由" help="限制未通过 TUN 的连接，可能影响其他 VPN"
        checked={s.tunStrictRoute} update={tunStrictRoute=>apply({tunStrictRoute})}/>
      <Toggle name="接管 IPv6" help="同时处理 IPv6 连接"
        checked={s.tunIPv6} update={tunIPv6=>tunIPv6 && s.tunMtu < 1280 ? toast.warn('请先将 MTU 调至 1280 或以上') : apply({tunIPv6})}/>
    </div>}
    {activeCategory === 'core' && <>
      <div className="bw-card">
        <h3>路由核心</h3>
        <Row name="运行配置" help={coreVersion}><button className="bw-button" onClick={inspect}><Code2 size={16}/>查看配置</button></Row>
        <Row name="日志级别" help="提高级别需要重载核心。只查连接时，直接到「日志」录制原文即可。">
          <Select ariaLabel="核心日志级别" value={s.logLevel} onChange={v=>apply({logLevel:v as AppSettings['logLevel']})}
            options={[{value:'error',label:'仅错误'},{value:'warn',label:'警告与错误'},{value:'info',label:'常规'},
              {value:'debug',label:'调试'},{value:'trace',label:'跟踪'}]}/>
        </Row>
        <Row name="流量统计端口" help="用于本机查询连接和速率">
          <SettingField name="流量统计端口" value={s.clashApiPort} range={[1,65535]}
            validate={v=>[s.mixedPort, s.mixedPort+1].includes(Number(v))?'端口与本地代理冲突':undefined}
            commit={v=>apply({clashApiPort:Number(v)})}/>
        </Row>
      </div>
      <div className="bw-card">
        <h3>网络检测</h3>
        <Row name="测速地址" help="用于节点连通性和延迟测试">
          <SettingField name="测速地址" value={s.testUrl} validate={text=>{
            try {
              const url = new URL(text);
              if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return;
            } catch {}
            return '请使用 HTTP 或 HTTPS 网址';
          }} commit={testUrl=>apply({testUrl})}/>
        </Row>
        <div className="bw-pref-targets">
          {Object.entries({Cloudflare:'https://cp.cloudflare.com/generate_204', Google:'https://www.google.com/generate_204',
            Gstatic:'https://www.gstatic.com/generate_204',Apple:'https://www.apple.com/library/test/success.html'}).map(([name,testUrl]) =>
              <button className="bw-link" key={name} aria-pressed={s.testUrl===testUrl} onClick={()=>apply({testUrl})}>{name}</button>)}
        </div>
        <Row name="超时时间" help="等待单个节点响应的最长时间，单位为毫秒">
          <SettingField name="超时时间" value={s.testTimeoutMs} range={[1000,15000]} commit={v=>apply({testTimeoutMs:Number(v)})}/>
        </Row>
        {!linux && <Row name="系统 DNS 缓存" help="切换网络后仍解析到旧地址时，可尝试刷新">
          <button className="bw-button" disabled={flushing} onClick={flush}>
            <RefreshCw size={15} className={flushing?'animate-spin':''}/>刷新缓存
          </button>
        </Row>}
      </div>
      <button className="bw-link bw-pref-reset" onClick={defaults}><ShieldCheck size={15}/>恢复默认设置</button>
      {config && <Portal><ModalShell onClose={() => setConfig(undefined)}><LiveConfig config={config}/></ModalShell></Portal>}
    </>}
  </section>;
}
