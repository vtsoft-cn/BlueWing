import { useEffect, useState } from 'react';
import { ChevronRight, Copy, GitFork, RotateCw, Settings, Terminal } from 'lucide-react';
import { Gateway, formatUptime } from '../../renderer/overview/Gateway';
import { TrafficChart, useTraffic } from './Traffic';
import { ModePicker, Nodes, modes, type Open } from './Panels';
import type { Command, Snapshot } from '../contract';
import type { Theme } from './Appearance';
import type { Navigate } from './Console';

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
  ['routing', GitFork, '网站分流', '配置域名与网段规则'],
  ['logs', Terminal, '运行日志', '查看连接与异常'],
  ['settings', Settings, '服务设置', '管理端口、DNS 与启动'],
] as const;

export function Dashboard({data, act, operation, busy, open, navigate, info, theme}: {
  data: Snapshot; act: (cmd: Command) => void; operation?: Command['op']; busy: boolean; open: Open;
  navigate: Navigate; info: (text:string) => void; theme: Theme;
}) {
  const active = data.nodes.find(n => n.id === data.selected);
  const direct = data.mode === 'direct';
  const running = !!data.startedAt;
  const empty = !active && !direct;
  const address = '127.0.0.1:' + data.prefs.port;
  const status = busy ? (operation === 'stop' ? '正在断开' : operation === 'start' ? '正在连接' : '正在切换')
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
        direct={direct} status={status} action={empty ? '导入节点' : running ? '停止代理' : '启动代理'}
        name={direct ? '本机直连' : active?.name || '添加节点'}
        protocol={direct ? 'DIRECT' : active?.type.toUpperCase() ?? '导入节点分享链接'}
        elapsed={data.startedAt ? <Elapsed duration={data.serverTime - data.startedAt}/> : null}
        down={latest?.downloadSpeed} up={latest?.uploadSpeed}
        choose={() => open({type:empty ? 'import' : 'outlet'})}
        toggle={() => empty ? open({type:'import'}) : act({op:running ? 'stop' : 'start'})}>
        <button type="button" onClick={copy} title="复制服务器本机 HTTP / SOCKS5 地址" className="proxy-address">
          {address}<Copy size={14}/>
        </button>
        {running && <button type="button" disabled={busy} onClick={() => act({op:'restart'})}><RotateCw size={15}/>重启</button>}
        <button type="button" className="bw-link" onClick={() => navigate('routing')}>
          {modes[data.mode]}<ChevronRight size={14}/>
        </button>
      </Gateway>
      <Nodes data={data} act={act} open={open} busy={busy} more={() => navigate('nodes')}/>
      <TrafficChart {...traffic} running={running}/>
      <section className="bw-card panel quick">
        <div className="bw-line">
          <h3>流量出口</h3>
          <button onClick={() => navigate('routing')} className="bw-link">配置规则<ChevronRight size={14}/></button>
        </div>
        <ModePicker mode={data.mode} busy={busy} set={mode => act({op:'mode',mode})}/>
        <p>{{rule:'局域网和国内地址默认直连，其他流量走所选节点。',global:'局域网直连，其他流量走所选节点。',direct:'所有流量都使用服务器本机网络。'}[data.mode]}</p>
        <dl>
          <div><dt>自定义规则</dt><dd>{data.rules.length} 条</dd></div>
          <div><dt>广告拦截</dt><dd>{data.prefs.blockAds ? '已开启' : '已关闭'}</dd></div>
          <div><dt>自动启动代理</dt><dd>{data.prefs.autoStart ? '已开启' : '已关闭'}</dd></div>
        </dl>
      </section>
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
