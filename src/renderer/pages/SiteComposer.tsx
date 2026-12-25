import { Segment } from '../components/Segment';
import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Ban, Check, Globe2, Network, Plus, Server, Waypoints, X } from 'lucide-react';
import type { ProxyNode, RouteRule } from '../../types';
import { isSiteOnly, matchesSite, parseSites, type SitePattern } from '../../utils/sitePatterns';
import { containsAddress } from '../overview/diagnosis';
import { Select } from '../components/Select';

type Props = {
  initialHost?: string;
  nodes: ProxyNode[];
  rules: RouteRule[];
  onAdd: (rules: RouteRule[]) => Promise<boolean>;
  onEdit: (rule: RouteRule) => void;
  disabled?: boolean;
};

const actions = [
  ['direct', '排除代理', ArrowRight],
  ['proxy', '走代理', Waypoints],
  ['node', '指定节点', Server],
  ['block', '阻止', Ban],
] as const;
type Action = typeof actions[number][0];

function describe(p: SitePattern) {
  if (p.kind === 'suffix') return p.value + ' 及所有子域名';
  if (p.kind === 'network') {
    if (!p.text.endsWith('.*')) return '网段 ' + p.text;
    const end = p.value.split('/')[0].split('.');
    end.fill('255', p.text.split('.').length - 1);
    return p.value.split('/')[0] + ' – ' + end.join('.');
  }
  return '仅匹配 ' + p.text;
}

function preview(input: string, rules: RouteRule[], outbound: string) {
  let patterns: SitePattern[];
  try { patterns = parseSites(input); }
  catch (err) { return { error: (err as Error).message, patterns: [], fresh: [] }; }
  const entries = rules.filter(isSiteOnly);
  const fresh: SitePattern[] = [];
  let overlap: RouteRule | undefined;
  for (const p of patterns) {
    const ip = p.kind === 'ip' || p.kind === 'network';
    const same = entries.find(r => (ip ? r.ip : r.domains)?.some(x => x.toLowerCase() === p.text));
    if (same) {
      if (!same.enabled || same.outbound !== outbound) return { conflict: same, patterns, fresh: [] };
      continue;
    }
    overlap ??= entries.find(r => r.enabled && r.outbound !== outbound && (ip ?
      r.ip?.some(x => containsAddress(x, p.value.split('/')[0]) || containsAddress(p.value, x.split('/')[0])) :
      r.domains?.some(x => matchesSite(p.value, x) || matchesSite(x.replace(/^\*\./, ''), p.text))));
    fresh.push(p);
  }
  return { patterns, fresh, overlap };
}

export function SiteComposer({ initialHost = '', nodes, rules, onAdd, onEdit, disabled }: Props) {
  const [input, setInput] = useState(initialHost);
  const [action, setAction] = useState<Action>('direct');
  const [selected, setSelected] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [success, setSuccess] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const available = nodes.filter(n => !n.credentialsUnavailable);
  const node = available.find(n => n.id === selected) ?? (!selected ? available[0] : undefined);
  const outbound = action === 'node' ? node?.id || '' : action;
  const { patterns, fresh, error, conflict, overlap } = useMemo(
    () => preview(input, rules, outbound), [input, rules, outbound]);
  const first = patterns[0];
  const single = patterns.length === 1 && first;
  const missing = action === 'node' && !node;
  const filled = !!input.trim();
  const duplicate = filled && !!patterns.length && !fresh.length && !conflict;
  function update(value: string) {
    setAttempted(false);
    setSuccess('');
    setInput(value);
  }
  async function add() {
    if (!filled || disabled || missing) return;
    if (!fresh.length) { setAttempted(true); return; }
    const inserted = fresh.map(p => ({
      id: crypto.randomUUID(), name: p.text, enabled: true, outbound,
      ...(p.kind === 'network' || p.kind === 'ip' ? {ip: [p.text]} : {domains: [p.text]}),
    }));
    if (await onAdd(inserted)) {
      update('');
      setSuccess('已添加 ' + (inserted.length === 1 ? inserted[0].name : inserted.length + ' 条规则'));
    }
    requestAnimationFrame(() => field.current?.focus());
  }

  return <section className="bw-card bw-sites-new">
    <div className="bw-sites-bar">
      <h3><Globe2 size={17}/>快速添加</h3>
      <Segment value={action}  aria-label="网站处理方式">
        {actions.map(([key, label, Icon]) => <button key={key} type="button" aria-pressed={action === key}
          onClick={() => { setAction(key); setSuccess(''); field.current?.focus(); }}><Icon size={14}/>{label}</button>)}
      </Segment>
    </div>
    <form onSubmit={e => { e.preventDefault(); void add(); }}>
      <div className="bw-sites-input">
        <Network size={17}/>
        <textarea ref={field} id="website-input" autoComplete="off" spellCheck={false}
          rows={Math.min(4, input.split('\n').length)} aria-label="域名、网址或 IP" aria-describedby="website-preview"
          aria-invalid={attempted && !!error} placeholder="*.example.com、192.168.* 或粘贴网址"
          disabled={disabled} value={input} onChange={e => update(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault(); void add();
            }
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) update('');
          }} />
        {filled && <button type="button" disabled={disabled} aria-label="清空输入" onClick={() => { update(''); field.current?.focus(); }}><X size={15}/></button>}
      </div>
      {action === 'node' && <Select ariaLabel="指定出口节点" className="bw-site-node" value={node?.id || ''}
        onChange={setSelected} options={available.map(n => ({value:n.id, label:n.name}))} placeholder="选择节点"/>}
      <button className="bw-primary" disabled={disabled || missing || !filled || duplicate || !!conflict} type="submit">
        <Plus size={16}/>{fresh.length > 1 ? '添加 ' + fresh.length + ' 条' : '添加'}
      </button>
    </form>
    <div id="website-preview" className="bw-site-preview" role="status">
      {missing ? <span className="bw-caution">请先在节点页添加可用节点</span>
        : conflict ? <><span>已有同一地址的规则「{conflict.name}」{!conflict.enabled && '，当前已停用'}</span>
            <button className="bw-link" onClick={() => onEdit(conflict)}>编辑已有规则</button></>
        : duplicate ? <span>这条规则已经存在，无需重复添加。</span>
        : filled && error ? <span className={attempted ? 'bw-caution' : ''}>{error}</span>
        : single ? <>
          <span>{describe(single)}</span>
          {(single.kind === 'exact' || single.kind === 'suffix') && <button type="button" className="bw-link"
            onClick={() => { update(single.kind === 'suffix' ? single.value : '*.' + single.value); field.current?.focus(); }}>
            {single.kind === 'suffix' ? '仅匹配主域' : '包含子域名'}
          </button>}
        </> : patterns.length ? <span>{fresh.map(p => p.text).join('、')}{patterns.length !== fresh.length && ' · 已跳过重复规则'}</span>
        : success ? <span className="bw-site-added"><Check size={14}/>{success}</span>
        : <><span>*.example.com 匹配主域和子域，example.com 只匹配本身。</span><span>多条用逗号或换行分隔</span></>}
    </div>
    {overlap && <p role="status" className="bw-caution">与「{overlap.name}」的范围重叠，添加后新规则排在前面。</p>}
  </section>;
}
