import { linux } from '../platform';
import { nativeProcessName } from '../../utils/appNames';
import { Segment } from '../components/Segment';
import React, { useEffect, useState } from 'react';
import { AppWindow, Check, Globe, Network, Search } from 'lucide-react';
import type { InstalledAppInfo, ProxyNode, RouteRule } from '../../types';
import { canBackUpUpload, canPairUdp, supportsIndependentConnection } from '../../utils/routingPools';
import { parseRuleDomains, addressPattern, parseSites } from '../../utils/sitePatterns';
import { isValidIpLiteral } from '../../utils/ip';
import { ModalCloseX, useModalClose } from '../components/ModalShell';
import { Select } from '../components/Select';
import { Button, FieldLabel, Input, Textarea, inputCls } from '../components/ui';

interface Props {
  draftHost?: string;
  canRecover: boolean;
  className?: string;
  rule: RouteRule | null;
  nodes: ProxyNode[];
  activeNodeId: string;
  onSave: (rule: RouteRule) => void;
}

const lines = (text: string) => Array.from(new Set(text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)));
const fileName = (value: string) => value.replace(/^"|"$/g, '').split(/[\\/]/).pop() || '';

function UploadComparison({ primaryId, backupId }: { primaryId: string; backupId?: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  async function compare() {
    setBusy(true);
    setResult('');
    try {
      const ids = backupId ? [primaryId, backupId] : [primaryId];
      const speeds = await window.electronAPI.speedTest.testUpload(ids);
      const format = (v: number) => v > 0 ? Math.round(v / 1024) + ' KiB/s' : '未测通';
      setResult(speeds.length === ids.length
        ? '主线路 ' + format(speeds[0]) + (backupId ? ' · 备用 ' + format(speeds[1]) : '')
        : '请确认代理已启动，节点可用');
    } catch {
      setResult('测速失败，请检查线路');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
      <button type="button" disabled={busy} onClick={compare}
        className="rounded-lg bg-blue-500/10 px-2.5 py-1.5 font-medium text-blue-600 disabled:opacity-60 dark:text-blue-400">
        {busy ? '测速中…' : backupId ? '对比上传速度' : '测试上传速度'}
      </button>
      <span role="status" className="text-slate-500 dark:text-slate-400">{result || '每条线路向 Cloudflare 上传 256 KiB 随机数据'}</span>
    </div>
  );
}
const matchTypes = [
  { key: 'site', label: '网站 / IP', icon: Globe },
  { key: 'app', label: linux ? 'Linux 程序' : 'Windows 程序', icon: AppWindow },
] as const;

export function RouteRuleEditor({ rule, draftHost, nodes, activeNodeId, onSave, className, canRecover }: Props) {
  const close = useModalClose();
  const draftIp = !!draftHost && isValidIpLiteral(draftHost);
  const [name, setName] = useState(rule?.name || draftHost || '');
  const [outbound, setOutbound] = useState(rule?.outbound || 'proxy');
  const [independent, setIndependent] = useState(rule?.independentConnection === true);
  const [mode, setMode] = useState(rule?.independentMode ?? 'auto');
  const [backupId, setBackupId] = useState(rule?.uploadFallbackId ?? '');
  const [domains, setDomains] = useState(rule?.domains?.join('\n') || (draftHost && !draftIp ? draftHost : ''));
  const [ips, setIps] = useState(rule?.ip?.join('\n') || (draftIp ? draftHost! : ''));
  const [programs, setPrograms] = useState(rule?.processName?.join('\n') || '');
  const [applications, setApplications] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [showIP, setShowIP] = useState(!!rule?.ip?.length || draftIp);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'site' | 'app'>(rule?.processName?.length || rule?.processPath?.length ? 'app' : 'site');
  const combined = !!((rule?.domains?.length || rule?.ip?.length) && (rule.processName?.length || rule.processPath?.length));
  const current = nodes.find(n => n.id === activeNodeId);
  const target = outbound === 'proxy' ? current : nodes.find(n => n.id === outbound);
  const supported = supportsIndependentConnection(target);
  const managed = supported && target?.type === 'vless' && !target.rawOutbound;
  const fixed = !['direct', 'block', 'proxy'].includes(outbound);
  const automatic = fixed && independent && managed && mode === 'auto';
  const backups = nodes.filter(n => canBackUpUpload(n, outbound));
  const backup = backups.find(n => n.id === backupId);
  const automaticUdp = target?.protocolFallbackId ? nodes.find(n => n.id === target.protocolFallbackId && canPairUdp(target, n)) : undefined;
  const isApp = kind === 'app';
  const selected = lines(programs);
  const matches = applications.filter(app => app.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    if (!isApp || !window.electronAPI) return;
    let disposed = false;
    window.electronAPI.routing.getRunningApps().then((apps: InstalledAppInfo[]) => {
      const names = apps.map(a => fileName(a.exePath)).filter(s => linux ? nativeProcessName(s) : /\.exe$/i.test(s));
      if (!disposed) setApplications(Array.from(new Set(names)));
    }).catch(() => { /* Manual input remains available. */ });
    return () => { disposed = true; };
  }, [isApp]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let domainList: string[] = [], ipList: string[] = [];
    if (!isApp || combined) {
      try {
        for (const line of lines(domains)) {
          if (/^(keyword|regexp|geosite):/.test(line)) domainList.push(...parseRuleDomains(line));
          else for (const pattern of parseSites(line)) {
            if (pattern.kind === 'network' || pattern.kind === 'ip') ipList.push(pattern.text);
            else domainList.push(pattern.text);
          }
        }
        for (const ip of lines(ips)) ipList.push(/^geoip:[a-zA-Z0-9_.-]+$/.test(ip) ? ip : addressPattern(ip).text);
        domainList = [...new Set(domainList)];
        ipList = [...new Set(ipList)];
      } catch (err) { return setError((err as Error).message); }
    }
    const processName = isApp || combined ? selected : [];
    const previous = [...rule?.domains ?? [], ...rule?.ip ?? []];
    const onlyPattern = domainList.length + ipList.length === 1 && !isApp && !combined;
    const auto = !name.trim() || (previous.length === 1 && previous[0] === name.trim());
    const title = onlyPattern && auto ? (domainList[0] || ipList[0]) : name.trim();
    if (!title) return setError('请填写规则名称');
    if (fixed && !target) return setError('指定节点已不存在，请重新选择网络出口');
    if (automatic && canRecover && backupId && !backup) return setError('备用节点已失效，请重新选择或关闭备用线路');
    if (processName.some(p => linux ? !nativeProcessName(p) : !/^[^\\/:*?"<>|]+\.exe$/i.test(p))) return setError(linux ? '请填写程序文件名，例如 firefox，每行一个' : '请填写程序文件名，例如 Code.exe，每行一个');
    if (!processName.length && !domainList.length && !ipList.length && !(isApp && rule?.processPath?.length) &&
        !rule?.port && !rule?.protocol && !rule?.network) {
      return setError(isApp ? (linux ? '请选择程序或输入可执行文件名' : '请选择程序或输入 .exe 文件名') : '请至少填写一个域名或 IP 地址');
    }
    const result: RouteRule = {
      ...rule, id: rule?.id || crypto.randomUUID(), enabled: rule?.enabled ?? true, name: title, outbound,
      domains: domainList.length ? domainList : undefined, ip: ipList.length ? ipList : undefined,
      processName: processName.length ? processName : undefined,
      processPath: isApp || combined ? rule?.processPath : undefined,
      independentConnection: (fixed && independent) || undefined,
      independentMode: fixed && independent && !target?.rawOutbound && (mode === 'reuse' || mode === 'fresh') ? mode : undefined,
      uploadFallbackId: automatic ? backupId || undefined : undefined,
    };
    onSave(result);
    close();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="分流规则" className={`flex max-h-[92vh] w-full max-w-lg flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 ${className || ''}`}>
      <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-500/10 text-blue-500"><Network size={19} /></span>
        <h3 className="flex-1 text-sm font-bold text-slate-900 dark:text-slate-100">{rule ? '编辑分流规则' : '添加分流规则'}</h3>
        <ModalCloseX onClick={close} />
      </header>
      <form onSubmit={submit} className="flex min-h-0 flex-col text-xs">
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <FieldLabel htmlFor="rule-name">规则名称</FieldLabel>
            <Input id="rule-name" value={name} onChange={e => setName(e.target.value)} placeholder="例如 视频会议、开发工具" />
          </div>
          <div>
            <Segment value={kind} className="mb-3 w-full" aria-label="规则类型">
              {matchTypes.map(({ key, label, icon: Icon }) => (
                <button type="button" key={key} aria-pressed={kind === key} onClick={() => { setKind(key); setError(''); }}
                  className="flex-1 justify-center">
                  <Icon size={15}/>{label}
                </button>
              ))}
            </Segment>
            {combined && <p className="mb-2 text-amber-600 dark:text-amber-400">这条已有规则同时限制程序和目标地址，两个标签页中的条件均会保留。</p>}
            {isApp ? (
              <div className="space-y-2">
                <FieldLabel htmlFor="rule-programs">程序文件名 · 每行一个</FieldLabel>
                <Textarea id="rule-programs" rows={2} value={programs} onChange={e => setPrograms(e.target.value)} placeholder={linux ? 'firefox' : 'Code.exe'} className="font-mono" />
                {rule?.processPath?.map(p => <p key={p} className="break-all text-slate-500">已限定路径 {p}</p>)}
                {applications.length > 0 && <div>
                  <div className="mb-2 flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Search size={14}/><input type="search" aria-label="搜索程序" className="w-full bg-transparent outline-none" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索常用或运行中的程序" />
                  </div>
                  <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                    {matches.map(app => {
                      const chosen = selected.includes(app);
                      return <button key={app} type="button" aria-pressed={chosen}
                        onClick={() => setPrograms((chosen ? selected.filter(p=>p!==app) : [...selected, app]).join('\n'))}
                        className={'max-w-full truncate rounded-lg px-2 py-1.5 ' + (chosen ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                        {app}
                      </button>;
                    })}
                    {!matches.length && <span className="text-slate-500">未找到程序，可在上方直接输入。</span>}
                  </div>
                </div>}
                <p className="leading-5 text-slate-500 dark:text-slate-400">程序需使用系统代理或被 TUN 接管。只分流浏览器中的部分网站时，请按域名配置。</p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <FieldLabel htmlFor="rule-domains">网站和 IP · 可一次添加多条</FieldLabel>
                <Textarea id="rule-domains" rows={3} className="font-mono" value={domains} onChange={e => setDomains(e.target.value)}
                  placeholder={'*.example.com\nassets.example.org\n192.168.*'} />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">*.example.com 包含主域和所有子域。只写域名时精确匹配。</p>
                <button type="button" aria-expanded={showIP} className="pt-1 text-blue-600 dark:text-blue-400" onClick={()=>setShowIP(!showIP)}>
                  {showIP ? '收起 IP 与网段' : '+ 单独填写 IP 或网段'}
                </button>
                {showIP && <Textarea aria-label="IP 与网段" rows={2} className="font-mono" value={ips} onChange={e=>setIps(e.target.value)} placeholder={'192.168.1.0/24\ngeoip:cn'} />}
              </div>
            )}
          </div>
          <div>
            <FieldLabel>网络出口</FieldLabel>
            <Select ariaLabel="网络出口" className={inputCls} value={outbound}
              onChange={v=>{setOutbound(v); setIndependent(false); setMode('auto'); setBackupId(''); setError('');}}
              options={[
                { value:'proxy', label:'跟随当前代理' }, { value:'direct',label:'直连' }, { value:'block',label:'阻止连接' },
                ...nodes.map(n=>({value:n.id,label:'指定节点 · '+n.name, disabled:n.credentialsUnavailable})),
              ]} />
          </div>
          {(fixed || outbound === 'proxy') && (
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
              <input type="checkbox" aria-label="使用独立连接" className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" checked={independent} disabled={!supported && !independent}
                onChange={e=>{setIndependent(e.target.checked); if (e.target.checked && target) setOutbound(target.id);}} />
              <span>
                <span className="block font-semibold text-slate-800 dark:text-slate-100">使用独立连接</span>
                <span className="mt-1 block break-words text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                  {fixed && !target ? '指定节点已不存在，请重新选择。' : !supported
                    ? '先选择已开启连接复用的节点。支持 SMUX 的 VLESS 节点可在「节点 → 编辑」中开启。'
                    : '固定使用「'+target?.name+'」，切换主节点时保持不变。'}
                </span>
              </span>
            </label>
          )}
          {independent && managed && fixed && (
            <div>
              <Segment value={mode} className="w-full" aria-label="独立连接策略">
                {([['auto','自动恢复'],['reuse','始终复用'],['fresh','每次新建']] as const).map(([key,label])=>(
                  <button type="button" key={key} aria-pressed={mode === key} onClick={()=>setMode(key)}
                    className="flex-1 justify-center">
                    {label}
                  </button>
                ))}
              </Segment>
              <p className="mt-1.5 text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                {mode === 'fresh' ? '每条连接都通过指定节点新建隧道。适合频繁重连的程序，首次连接可能较慢。'
                  : mode === 'reuse' ? '这条规则始终使用自己的复用连接。'
                  : canRecover && automaticUdp && !backupId ? '跟随节点的双协议设置。TCP 异常时，新连接可使用同服务器的 UDP。'
                  : canRecover ? '多次握手无响应时，后续请求会通过原节点单独建连。'
                  : '本地控制接口已关闭，当前仅复用连接。也可以选择「每次新建」。'}
              </p>
              {automatic && canRecover && (
                <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <FieldLabel>{automaticUdp ? '单独指定备用线路' : '上传备用节点 · 可选'}</FieldLabel>
                  <Select ariaLabel="上传备用节点" className={inputCls} value={backupId} onChange={v => { setBackupId(v); setError(''); }}
                    options={[
                      { value: '', label: automaticUdp ? '跟随节点 · TCP / UDP 自动切换' : '不切换节点，仅提示' },
                      ...(backupId && !backup ? [{ value: backupId, label: '备用节点已失效', disabled: true }] : []),
                      ...backups.map(n => ({ value: n.id, label: n.name })),
                    ]} />
                  <p className="mt-1.5 text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                    {backup ? '上传持续缓慢时自动测试备用线路。速度达到 64 KiB/s 且至少为原来的两倍时，仅切换后续连接。'
                      : automaticUdp ? '单独指定后，这条规则优先使用自己的备用线路。' : '选择信任的备用节点后，才会自动测速并尝试切换。'}
                  </p>
                  {(backup?.insecure || backup?.rawOutbound?.tls?.insecure) &&
                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">该备用节点关闭了代理服务器证书校验，请确认你信任这条线路。</p>}
                  <UploadComparison key={outbound + '/' + backupId} primaryId={outbound} backupId={backup?.id || automaticUdp?.id} />
                </div>
              )}
            </div>
          )}
        </div>
        <footer className="border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {error && <p role="alert" className="mb-2 text-red-500">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">保存时代理可能短暂重连</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={close}>取消</Button>
              <Button type="submit"><Check size={15}/>{rule ? '保存修改' : '添加规则'}</Button>
            </div>
          </div>
        </footer>
      </form>
    </div>
  );
}
