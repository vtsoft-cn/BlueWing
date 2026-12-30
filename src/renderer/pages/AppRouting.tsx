import { linux, processKey } from '../platform';
import { nativeProcessName } from '../../utils/appNames';
import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, ArrowRight, Ban, Check, FolderOpen, Plus, RefreshCw, Search, Trash2, Waypoints } from 'lucide-react';
import type { AppRule, ApplicationTraffic, InstalledAppInfo, ProxyNode } from '../../types';
import { appName, processFile } from '../../utils/appNames';
import { AppMark, useAppDirectory } from '../components/AppIdentity';
import { ModalCloseX, ModalShell, useModalClose } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { Segment } from '../components/Segment';
import { formatSpeed } from '../components/TrafficRanking';
import { toast } from '../components/Toast';
import { useListMotion } from '../hooks/motion';
import { describeOutlet } from '../overview/outlets';
import { useVpnSnapshot } from '../vpn/useVpnSnapshot';
import './applications.css';

interface Props {
  appRules: AppRule[];
  nodes: ProxyNode[];
  applications?: ApplicationTraffic[];
  onSaveAppRules: (rules: AppRule[]) => Promise<boolean>;
  onOpenRouting: () => void;
}

type Action = AppRule['action'];
const policies = [['proxy','走代理',Waypoints],['direct','直连',ArrowRight],['block','阻止',Ban]] as const;
const file = (path: string) => processFile(path.trim().replace(/^["']|["']$/g, ''));
const keyOf = (path: string) => processKey(file(path));
const valid = (name:string) => linux ? nativeProcessName(name) : /^[^\\/:*?"<>|\x00-\x1f]{1,251}\.exe$/i.test(name);
type Add = (path: string, action: Action, name?:string) => Promise<boolean>;

function Policy({value, onSelect, label, busy}: {
  value: Action; onSelect: (action: Action) => void; label: string; busy:boolean;
}) {
  return <Segment value={value} aria-label={label} className="bw-policy" data-action={value}>
    {policies.map(([action,text,Icon])=><button type="button" key={action} aria-pressed={value===action}
      disabled={busy} onClick={()=>value !== action && onSelect(action)}>
      <Icon size={14} strokeWidth={2.2} aria-hidden="true"/>{text}
    </button>)}
    <span aria-hidden="true" className="bw-policy-ink">
      {policies.map(([action,text,Icon])=><span key={action} data-chosen={value===action}>
        <Icon size={14} strokeWidth={2.2}/>{text}
      </span>)}
    </span>
  </Segment>;
}

function ChooseApp({ add, blocked, busy, className }: {
  add:Add; blocked:Set<string>; busy:boolean; className?:string;
}) {
  const close = useModalClose();
  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [scan, rescan] = useState(0);
  const [text, setText] = useState('');
  const [action, setAction] = useState<Action>('proxy');
  useEffect(() => {
    let alive = true;
    setLoading(true);
    window.electronAPI.routing.getRunningApps().then((rows:InstalledAppInfo[])=>{
      if (!alive) return;
      const byName = new Map<string,InstalledAppInfo>();
      for (const row of rows) if (valid(file(row.exePath)) && !byName.has(keyOf(row.exePath))) {
        byName.set(keyOf(row.exePath), row);
      }
      setApps(Array.from(byName.values()).sort((a,b)=>(a.name || '').localeCompare(b.name || '','zh-CN')));
    }).catch(()=>{if (alive) toast.warn('暂时无法获取应用，可以选择程序文件');})
      .finally(()=>{if (alive) setLoading(false);});
    return ()=>{alive=false;};
  },[scan]);
  const identity = useAppDirectory(apps.map(a=>a.exePath));
  const q = text.trim().toLowerCase();
  const results = apps.filter(app=>!q || [app.exePath,app.name,identity(app.exePath).label]
    .join(' ').toLowerCase().includes(q));
  const typed = file(text);
  if (valid(typed) && !results.some(a=>keyOf(a.exePath)===keyOf(typed))) {
    results.unshift({exePath:typed,name:appName(typed)});
  }
  const list = useListMotion<HTMLDivElement>(JSON.stringify(results.map(a=>a.exePath)));
  const choose = async (app: InstalledAppInfo) => {
    if (!busy && await add(app.exePath,action,app.name)) close();
  };
  async function pick() {
    try {
      const name = await window.electronAPI.routing.chooseApp();
      if (name) setText(name);
    } catch { toast.error('未能选择应用文件'); }
  }
  return <section role="dialog" aria-modal="true" aria-label="添加应用"
    className={'bw-card bw-app-chooser '+className}>
    <header><h3>添加应用</h3><ModalCloseX/></header>
    <div className="bw-choose-tools">
      <label className="bw-search"><Search size={16}/>
        <input type="search" autoFocus value={text} onChange={e=>setText(e.target.value)}
          onKeyDown={e=>{
            if (e.key==='Escape' && text) { e.preventDefault(); e.stopPropagation(); setText(''); }
            if (e.key==='Enter' && !e.nativeEvent.isComposing && results.length===1 &&
              !blocked.has(keyOf(results[0].exePath))) void choose(results[0]);
          }}
          placeholder="搜索应用或输入程序文件名" aria-label="搜索应用或进程"/>
      </label>
      <button type="button" className="bw-button" onClick={pick}><FolderOpen size={15}/>选择文件</button>
    </div>
    <div className="bw-choose-tools">
      <Policy label="新应用的分流方式" value={action} onSelect={setAction} busy={busy}/>
      <button className="bw-link" disabled={loading} onClick={()=>rescan(s=>s+1)}>
        <RefreshCw size={14} className={loading?'animate-spin':''}/>{loading?'正在查找':'刷新列表'}
      </button>
    </div>
    <div className="bw-choose-list" ref={list}>
      {results.map(app=>{
        const info = identity(app.exePath);
        const exists = blocked.has(keyOf(app.exePath));
        return <button key={app.exePath} title={app.exePath} disabled={exists||busy} onClick={()=>void choose(app)}>
          <AppMark identity={info}/>
          <span className="bw-app-copy"><strong>{app.name || info.label}</strong><small>{info.process}</small></span>
          {exists ? <><Check size={15}/>已添加</> : <Plus size={16}/>}
        </button>;
      })}
      {!results.length && <p className="bw-quiet">{loading?'正在查找程序…':linux?'没有匹配的程序，请输入可执行文件名或从安装目录选择文件':'没有匹配的程序，可直接选择安装目录中的 .exe 文件'}</p>}
    </div>
    <p>点击应用即可添加，同名进程使用相同的分流方式。</p>
  </section>;
}

export function AppRouting({appRules,nodes,applications = [],onSaveAppRules,onOpenRouting}:Props) {
  const { snapshot } = useVpnSnapshot();
  const [busy,setBusy] = useState(false);
  const [chooser,setChooser] = useState(false);
  const [query,setQuery] = useState('');
  const traffic = new Map(applications.map(app=>[keyOf(app.name),app]));
  const blocked = new Set(appRules.map(row=>keyOf(row.exePath)));
  const recent = applications.filter(a=>valid(file(a.name)) && !blocked.has(keyOf(a.name)) &&
    a.downloadSpeed + a.uploadSpeed > 0).slice(0,6);
  // Rules target individual executable names, even when traffic is shown
  // as a single application. Identify same-title processes before filtering.
  const names = [...appRules.map(r=>r.exePath), ...recent.map(a=>a.name)];
  const identity = useAppDirectory(names);
  const labels = new Map<string,number>();
  for (const name of names) {
    const { label } = identity(name);
    labels.set(label,(labels.get(label) ?? 0) + 1);
  }
  const ruleLabel = ({label,process}:ReturnType<typeof identity>) =>
    (labels.get(label) ?? 0) > 1 ? label + ' · ' + process : label;
  const rows = appRules.filter(r=>[r.name,r.exePath,identity(r.exePath).label]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const list = useListMotion<HTMLDivElement>(JSON.stringify(rows.map(r=>r.id)));
  async function save(next: AppRule[]) {
    if (busy) return false;
    setBusy(true);
    try { return await onSaveAppRules(next); } finally { setBusy(false); }
  }
  const add:Add = async (path,action,name)=>{
    const exePath = file(path);
    if (!valid(exePath) || blocked.has(keyOf(exePath))) return false;
    return save([...appRules,{id:crypto.randomUUID(),name:name || appName(exePath),exePath,action,enabled:true}]);
  };
  function patch(app:AppRule, changes:Partial<AppRule>) {
    void save(appRules.map(r=>r===app?{...r,...changes}:r));
  }
  return <div className="bw-applications">
    <div className="bw-titlebar">
      <div><h2>应用分流</h2><p>按程序设置默认出口。选择阻止后，该程序的流量将被拦截。</p></div>
      <button className="bw-primary" onClick={()=>setChooser(true)}><Plus size={16}/>添加应用</button>
    </div>
    <section className="bw-card bw-app-rules">
      <header>
        <h3>已添加 <small>{appRules.length}</small></h3>
        <label className="bw-search"><Search size={15}/><input type="search" value={query}
          onChange={e=>setQuery(e.target.value)} aria-label="筛选应用规则" placeholder="查找应用"/></label>
      </header>
      <div ref={list} className="bw-app-policies">
        {rows.map(r=>{
          const info=identity(r.exePath);
          const label=ruleLabel(info);
          const sample=traffic.get(keyOf(r.exePath));
          const paths = sample?.paths?.filter(p=>p.active || p.downloadSpeed || p.uploadSpeed) ?? [];
          const routes = [...new Set(paths.map(p=>describeOutlet(p.tag,nodes,snapshot).name))].join('、');
          return <div className="bw-app-policy" key={r.id} data-enabled={r.enabled}>
            <button type="button" role="switch" aria-label={'启用 '+label+' 的规则'} aria-checked={r.enabled}
              disabled={busy} onClick={()=>patch(r,{enabled:!r.enabled})}><i className="bw-switch"/></button>
            <AppMark identity={info}/>
            <span className="bw-app-copy" title={info.detail}><strong>{label}</strong>
              <small title={routes}>{!r.enabled?'已停用':routes || (sample ? '正在传输' : '暂无流量')}</small></span>
            <span className="bw-app-rate">
              <ArrowDown size={14}/>{sample?formatSpeed(sample.downloadSpeed):'—'}
              <ArrowUp size={14}/>{sample?formatSpeed(sample.uploadSpeed):'—'}
            </span>
            <Policy value={r.action} onSelect={action=>patch(r,{action,enabled:true})} label={label+' 的分流方式'} busy={busy}/>
            <button className="bw-app-delete" aria-label={'删除 '+label+' 的规则'} disabled={busy}
              onClick={()=>void save(appRules.filter(a=>a!==r))}><Trash2 size={15}/></button>
          </div>;
        })}
        {!rows.length && <div className="bw-quiet">{appRules.length?'没有匹配的应用':'还没有应用规则，可从下方选择或点击添加应用'}</div>}
      </div>
      <footer>已匹配的网站规则优先于应用默认出口。
        <button className="bw-link" onClick={onOpenRouting}>网站分流<ArrowUpRight size={14}/></button></footer>
    </section>
    {!!recent.length && <section className="bw-card bw-recent-apps">
      <h3>正在使用网络</h3>
      {recent.map(app=>{
        const info=identity(app.name);
        return <div key={app.name}>
          <AppMark identity={info}/>
          <span className="bw-app-copy" title={info.detail}><strong>{ruleLabel(info)}</strong>
            <small>{formatSpeed(app.downloadSpeed+app.uploadSpeed)}</small></span>
          <button className="bw-link" disabled={busy} onClick={()=>void add(app.name,'direct',info.label)}>直连</button>
          <button className="bw-link" disabled={busy} onClick={()=>void add(app.name,'proxy',info.label)}>走代理</button>
        </div>;
      })}
    </section>}
    {chooser && <Portal><ModalShell onClose={()=>setChooser(false)}>
      <ChooseApp blocked={blocked} add={add} busy={busy}/>
    </ModalShell></Portal>}
  </div>;
}
