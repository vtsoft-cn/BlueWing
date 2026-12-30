import { useEffect, useState } from 'react';
import { ArrowRightLeft, ChevronRight, Radio, ShieldCheck } from 'lucide-react';
import type { ProxyNode, RuleHealth } from '../../types';
import { canPairUdp, supportsTcpPrimary } from '../../utils/routingPools';
import { Select } from '../components/Select';
import { inputCls } from '../components/ui';

export function useRouteHealth(enabled = true) {
  const [health, setHealth] = useState<RuleHealth[]>([]);
  useEffect(() => {
    if (!enabled) { setHealth(current => current.length ? [] : current); return; }
    const core = window.electronAPI?.core;
    if (!core?.onRuleHealth) return;
    let stale = false;
    const unsubscribe = core.onRuleHealth(value => { stale = true; setHealth(value); });
    core.getRuleHealth().then(value => { if (!stale) setHealth(value); }).catch(() => {});
    return () => { stale = true; unsubscribe(); };
  }, [enabled]);
  return health;
}

export function ProtocolSettings({ node, nodes, change }: {
  node: Partial<ProxyNode>; nodes: ProxyNode[]; change: (id?: string) => void;
}) {
  if (!supportsTcpPrimary(node)) return null;
  const choices = nodes.filter(n => canPairUdp(node, n));
  const selected = choices.find(n => n.id === node.protocolFallbackId);
  const missing = !!node.protocolFallbackId && !selected;
  const active = !!selected;
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-700/70 overflow-hidden">
      <div className="flex items-center gap-2.5 px-3.5 py-3 bg-slate-50 dark:bg-slate-800/50">
        <ArrowRightLeft size={16} className="text-blue-500" />
        <h4 className="font-semibold flex-1">双协议切换</h4>
        <span className={active ? 'text-emerald-500' : 'text-slate-500'}>{active ? '自动' : '仅 TCP'}</span>
      </div>
      <div className="space-y-3 p-3.5">
        <div className="flex items-center gap-3">
          <div className="shrink-0">
            <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">首选</p>
            <div className="flex h-9 items-center gap-1.5 font-medium"><Radio size={14} className="text-blue-500"/> TCP · VLESS</div>
          </div>
          <div className="flex-1 min-w-0">
            <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">备用 · 同一服务器</p>
            <Select ariaLabel="UDP 备用线路" value={node.protocolFallbackId || ''} className={inputCls}
              options={[{value: '', label: '关闭自动切换'},
                ...(missing ? [{value: node.protocolFallbackId!, label: '备用节点不可用', disabled: true}] : []),
                ...choices.map(n => ({value: n.id, label: n.name}))]}
              onChange={id => change(id || undefined)} />
          </div>
        </div>
        <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
          {missing ? '请重新选择同地址的 Hysteria 2 节点，或关闭自动切换。'
            : !choices.length ? '先添加服务器地址相同、已开启证书校验的 Hysteria 2 节点。'
            : active ? '持续异常时验证 UDP，只切换新连接。TCP 连续两次恢复后自动切回。开启后会向 Cloudflare 发送随机测速数据。'
            : '选择 Hysteria 2 节点后启用，原有连接不受切换影响。'}
        </p>
      </div>
    </section>
  );
}

export function TransportOverview({ running, udp, state, manage, restore }: {
  running: boolean; udp: boolean; state: 'paired' | 'disabled' | 'available' | 'missing' | 'empty';
  manage: () => void; restore: () => void;
}) {
  const needsImport = state === 'empty' || state === 'missing';
  const backupState = {
    paired: running && udp ? '使用中' : '备用',
    disabled: '控制接口已关闭',
    available: '待配对',
    missing: '备用节点不可用',
    empty: '未配置',
  }[state];
  const path = (protocol: string, name: string, selected: boolean, state: string) => (
    <div className="flex min-w-0 items-center gap-2">
      <span className={`h-2 w-2 shrink-0 rounded-full ${selected
        ? 'bg-emerald-500 ring-4 ring-emerald-500/10' : 'bg-slate-300 dark:bg-slate-600'}`} />
      <div className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-semibold text-slate-800 dark:text-slate-100">{protocol}</span>
        <span className="text-slate-500 dark:text-slate-400">{name}</span>
      </div>
      <span className={`shrink-0 text-[11px] ${selected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>{state}</span>
    </div>
  );
  return (
    <div className="relative mt-3 flex items-center gap-4 border-t border-slate-200/80 pt-4 text-xs dark:border-slate-800">
      <div className="flex flex-1 flex-wrap items-center gap-x-5 gap-y-2.5 pl-1" role="status" aria-label="双协议线路">
        {path('TCP', 'VLESS', running && !udp, running ? (udp ? '等待恢复' : '使用中') : '首选')}
        <span className="hidden h-px min-w-6 max-w-16 flex-1 bg-slate-200 dark:bg-slate-700 sm:block" />
        <ArrowRightLeft size={15} className={state === 'paired' ? 'text-blue-500' : 'text-slate-400'}
          aria-label={state === 'paired' ? '自动切换' : '未启用自动切换'}/>
        <span className="hidden h-px min-w-6 max-w-16 flex-1 bg-slate-200 dark:bg-slate-700 sm:block" />
        {path('UDP', 'Hysteria 2', running && udp, backupState)}
      </div>
      <button type="button" onClick={needsImport ? restore : manage}
        title={needsImport ? '从原电脑导入包含 TCP 和 UDP 节点的加密备份' : undefined}
        className="flex shrink-0 items-center gap-1 text-blue-600 hover:underline dark:text-blue-400">
        {needsImport ? '导入双协议备份' : state === 'available' ? '配对备用节点' : '管理节点'} <ChevronRight size={14} />
      </button>
    </div>
  );
}

export function ProtocolStatus({ paired, running, status }: {
  paired: boolean; running: boolean; status?: RuleHealth;
}) {
  const udp = status?.path === 'backup';
  return (
    <div className="flex items-center gap-2 mt-3 text-[11px] leading-5">
      <ArrowRightLeft size={13} className="text-blue-500 shrink-0" />
      <span className="font-semibold">{!running || !paired ? '双协议' : udp ? 'UDP' : 'TCP'}</span>
      <span className="truncate text-slate-500 dark:text-slate-400">
        {!paired ? '备用节点不可用' : !running ? 'TCP 优先 · UDP 备用' :
          udp ? 'TCP 连续异常，已切换备用' : status ? '主线路已恢复' : '自动切换 · UDP 备用'}
      </span>
    </div>
  );
}

export function CertificateInfo() {
  return <div className="flex gap-2 items-center text-emerald-600 dark:text-emerald-400 text-xs">
    <ShieldCheck size={15}/> 已绑定服务器证书，连接时校验主机名
  </div>;
}
