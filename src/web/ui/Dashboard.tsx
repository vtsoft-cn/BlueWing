import { useEffect, useState } from 'react';
import { ChevronRight, Copy, RotateCw, Settings, Terminal } from 'lucide-react';
import { SplitRoute } from '../../renderer/components/NetworkGlyphs';
import { QuickWebsiteTest } from '../../renderer/overview/QuickWebsiteTest';
import type { useWebsiteTest } from '../../renderer/overview/useWebsiteTest';
import { Gateway, formatUptime } from '../../renderer/overview/Gateway';
import { TrafficChart, useTraffic } from './Traffic';
import { ModePicker, Nodes, modes, type Open } from './Panels';
import type { Command, Snapshot } from '../contract';
import type { Theme } from './Appearance';
import type { Navigate } from './Console';
import { CompanySummary } from './Enterprise';
import type { Prompt } from './CompanySheet';

// The browser's wall clock may differ from the remote server's.
function Elapsed({duration}: {duration: number}) {
  const [seconds, update] = useState(() => Math.floor(duration / 1000));
  useEffect(() => {
    const baseline = performance.now();
    const tick = () => update(Math.floor((duration + performance.now() - baseline) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [duration]);
  return <>{formatUptime(Math.max(0, seconds))}</>;
}

const shortcuts = [
  ['routing', SplitRoute, '网站分流', '配置规则与实测网站访问'],
  ['logs', Terminal, '运行日志', '查看连接与异常'],
  ['settings', Settings, '服务设置', '管理端口、DNS 与启动'],
] as const;

export function Dashboard({data, act, operation, busy, open, navigate, info, theme, prompt, showCompany, inspect, website, more}: {
  website: ReturnType<typeof useWebsiteTest>; more: () => void;
  data: Snapshot; act: (cmd: Command) => void; operation?: Command['op']; busy: boolean; open: Open;
  inspect:()=>void; navigate: Navigate; info: (text:string) => void; theme: Theme;
  prompt:Prompt; showCompany:(id?:string)=>void;
}) {
  const active = data.nodes.find(n => n.id === data.selected);
  const direct = data.mode === 'direct';
  const running = !!data.startedAt && !data.vpnOnly;
  const empty = !active && !direct;
  const address = '127.0.0.1:' + data.prefs.port;
  const switching = busy && (operation === 'select' || operation === 'mode');
  const powerPending = busy && (operation === 'start' || operation === 'stop' || operation === 'restart');
  const status = switching ? '正在切换' : powerPending ? (operation === 'stop' ? '正在断开' : operation === 'start' ? '正在连接' : '正在重启')
    : running ? '已连接' : '未连接';
  const traffic = useTraffic(data.startedAt);
  const latest = traffic.history.at(-1)?.stats;
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); info('已复制服务器本机代理地址'); }
    catch { info('地址为 ' + address + '，请手动复制'); }
  };
  return <div className="bw-dashboard">
    <div className="bw-home-grid">
      <Gateway appearance={theme.value} dark={theme.dark} running={running} busy={busy} stopping={operation === 'stop'}
        powerPending={powerPending} switching={switching}
        direct={direct} status={status} action={empty ? '导入节点' : running ? '停止代理' : '启动代理'}
        name={direct ? '本机直连' : active?.name || '添加节点'}
        protocol={direct ? 'DIRECT' : active?.type.toUpperCase() ?? '导入节点分享链接'}
        probe={<QuickWebsiteTest test={website} node={active?.name} more={more} server/>}
        elapsed={running && data.startedAt ? <Elapsed duration={data.serverTime - data.startedAt}/> : null}
        down={latest?.downloadSpeed} up={latest?.uploadSpeed}
        choose={() => open({type:empty ? 'import' : 'outlet'})}
        toggle={() => empty ? open({type:'import'}) : act({op:running ? 'stop' : 'start'})}>
        <button type="button" onClick={copy} title="复制服务器本机 HTTP / SOCKS5 地址" className="proxy-address">
          {address}<Copy size={14}/>
        </button>
        {running && <button type="button" disabled={busy} onClick={() => act({op:'restart'})}><RotateCw size={15}/>重启</button>}
        {data.vpnOnly && <button className="bw-link" onClick={() => showCompany()}>仅企业接入</button>}
        <button type="button" className="bw-link" onClick={inspect}>排查<ChevronRight size={14}/></button>
        <button type="button" className="bw-link" onClick={() => navigate('routing')}>
          {modes[data.mode]}<ChevronRight size={14}/>
        </button>
      </Gateway>
      <CompanySummary companies={data.companies} busy={busy} prompt={prompt} show={showCompany}/>
      <TrafficChart {...traffic} running={!!data.startedAt}/>
      <Nodes data={data} act={act} open={open} busy={busy} more={() => navigate('nodes')}>
        <div className="quick">
          <ModePicker mode={data.mode} busy={busy} set={mode => act({op:'mode',mode})}/>
          {data.vpnOnly && <p>公网代理未启动，公司资源以外的流量直连。</p>}
        </div>
      </Nodes>
    </div>
    <div className="bw-quick-actions">
      {shortcuts.map(([target, Icon, label, detail]) =>
        <button className="bw-card" key={target} onClick={() => navigate(target)}>
          <span className="bw-tool-tile"><Icon size={19}/></span>
          <span><strong>{label}</strong><small>{detail}</small></span>
          <ChevronRight size={16}/>
        </button>)}
    </div>
  </div>;
}
