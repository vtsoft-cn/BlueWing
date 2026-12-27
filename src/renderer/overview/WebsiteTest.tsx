import { Activity, ArrowRight, ChevronDown, CircleAlert, CircleCheck, Clock3, Globe2, Info, LoaderCircle,
  Play, RefreshCw, Route, ScanLine, Square, Timer } from 'lucide-react';
import { firstByte, finished, runningWebsite, websiteModes, type WebsiteMode, type WebsiteRun } from '../../types/website';
import { targets } from '../../utils/website';
import { finding, modeNames, phases, problem, stages } from '../../utils/websiteResult';
import { Segment } from '../components/Segment';
import type { useWebsiteTest } from './useWebsiteTest';
import './website.css';

type Props = {
  test: ReturnType<typeof useWebsiteTest>;
  node?: string;
  server?: boolean;
  onNodes: () => void;
  onRules: (host: string) => void;
  onDns?: () => void;
};
const durations = [[0, '快速对比'], [60, '空闲 1 分钟'], [300, '空闲 5 分钟']] as const;
const elapsed = (ms?: number) => ms === undefined ? '—' : ms + ' ms';

function Path({ run, mode, max }: { run?: WebsiteRun; mode: WebsiteMode; max: number }) {
  const s = run?.[mode];
  const pending = s && !finished(s);
  const error = s && problem(s);
  const waiting = s?.stage === 'idle' && pending;
  const total = s && firstByte(s);
  const Icon = mode === 'rule' ? Route : Globe2;
  const status = (code: number) => <span className="wt-status" data-ok={code < 300}>HTTP {code}</span>;
  return <div className="wt-path" data-path={mode}>
    <div className="wt-route">
      <strong><Icon size={16}/>{modeNames[mode]}</strong>
      {s?.outlet && <span className="wt-outlet" title={s.outlet}>{s.outlet}{s.protocol && ' · ' + s.protocol}</span>}
      {!s && <span className="wt-outlet">{mode === 'rule' ? '按网站规则选择出口' : '默认使用所选代理节点'}</span>}
      {s?.status && status(s.status)}
      <strong className="wt-value">{elapsed(total)}</strong>
    </div>
    <div className="wt-track" aria-hidden="true" data-loading={pending && !s.status}>
      {phases.map(({key}) => <i key={key} data-phase={key}
        style={{width: (s?.[key] ?? 0) / max * 100 + '%'}}/>)}
    </div>
    {s && (pending || error || s.reuseStatus) && <div className="wt-note" data-issue={!!error && s.failure !== 'cancelled'}>
      {error ? <><CircleAlert size={14}/>{error}</>
        : waiting ? <><Clock3 size={14}/>保持原连接，{s.remaining ?? run?.seconds} 秒后复测</>
        : pending ? <><LoaderCircle className="wt-spin" size={14}/>{stages[s.stage]}中…</>
        : <><CircleCheck size={14}/>原连接复用成功 · {elapsed(s.reuseMs)} {s.reuseStatus && status(s.reuseStatus)}</>}
    </div>}
  </div>;
}

function Breakdown({ run }: { run?: WebsiteRun }) {
  const max = Math.max(1, ...websiteModes.map(mode =>
    phases.reduce((sum, {key}) => sum + (run?.[mode][key] ?? 0), 0)));
  return <section className="bw-card wt-results" aria-label="首次响应耗时">
    <div className="wt-heading">
      <h3><Activity size={17}/>首次响应耗时</h3>
      <span>{run ? new Date(run.startedAt).toLocaleTimeString('zh-CN', {hour12:false}) + ' · ' + run.node : '两种模式使用同一时间刻度'}</span>
    </div>
    {websiteModes.map(mode => <Path key={mode} run={run} mode={mode} max={max}/>)}
    <div className="wt-phases">
      {phases.map(({ name, key }) => <div key={key}>
        <span><i data-phase={key}/>{name}</span>
        {run ? <p>{key === 'tls' && run.url.startsWith('http:') ? 'HTTP 无需握手' :
          <>规则 <b>{elapsed(run.rule[key])}</b><span> / </span>全局 <b>{elapsed(run.global[key])}</b></>}</p>
          : <p>{{ dns: '查找网站地址', connect: '连接到目标地址', tls: '建立加密通道', wait: '请求发出至首字节' }[key]}</p>}
      </div>)}
    </div>
  </section>;
}

function Insight({ run, onDns, onRules, onNodes }: Pick<Props, 'onDns' | 'onRules' | 'onNodes'> & { run: WebsiteRun }) {
  const result = finding(run);
  const action = result.link === 'nodes' ? onNodes : result.link === 'dns' ? onDns :
    result.link === 'rules' ? () => onRules(new URL(run.url).hostname) : undefined;
  const Icon = result.warn ? CircleAlert : ScanLine;
  return <div className="wt-insight" data-issue={!!result.warn} role="status">
    <Icon size={20}/>
    <div><strong>{result.title}</strong><p>{result.detail}</p></div>
    {action && <button type="button" className="bw-link" onClick={action}>
      {result.link === 'nodes' ? '查看节点' : result.link === 'dns' ? '查看 DNS' : '查看分流'}<ArrowRight size={14}/>
    </button>}
  </div>;
}

export function WebsiteTest({ test, node, server, ...actions }: Props) {
  const { run, busy, url, seconds, pending, edit, submit, error, available } = test;
  const locked = busy || pending;
  const ButtonIcon = pending ? LoaderCircle : busy ? Square : run ? RefreshCw : Play;
  return <div className="bw-webtest">
    <section className="bw-card wt-controls">
      <div className="wt-heading">
        <h3><Globe2 size={18}/>网站访问实测</h3>
        <span title={node}>{server ? 'Linux 服务器' : '本机'}{node && ' · ' + node}</span>
      </div>
      <form onSubmit={e => { e.preventDefault(); void submit(); }}>
        <div className="wt-input">
          <div className="bw-search">
            <Globe2 size={16}/>
            <input aria-label="测试网址" value={url} onChange={e => edit(e.target.value)} maxLength={4096}
              placeholder="输入公网域名或网址" autoCapitalize="none" autoComplete="off" spellCheck={false}
              inputMode="url" readOnly={locked}/>
          </div>
          {!node && !busy ? <button type="button" className="bw-primary" onClick={actions.onNodes}>选择节点<ArrowRight size={16}/></button>
            : <button type="submit" className={busy ? 'bw-button wt-stop' : 'bw-primary'}
              disabled={pending || !available || (!busy && !url.trim())}>
              <ButtonIcon size={15} className={pending ? 'wt-spin' : ''}/>
              {busy ? '停止实测' : run ? '重新实测' : '开始实测'}
            </button>}
        </div>
        <div className="wt-options">
          <div className="wt-targets" role="group" aria-label="常用网站">
            {targets.map(([name, host]) => <button type="button" key={name} disabled={locked}
              aria-pressed={url === host || url === 'https://' + host + '/'} title={host}
              onClick={() => edit(host)}>{name}</button>)}
          </div>
          <Segment aria-label="实测时长" value={seconds}>
            {durations.map(([value, label]) => <button key={value} type="button" disabled={locked}
              onClick={() => edit(url, value)} aria-pressed={seconds === value}>{label}</button>)}
          </Segment>
        </div>
      </form>
      <p className="wt-help">{seconds ? <Timer size={14}/> : <Info size={14}/>}
        {seconds ? '首次响应后保持连接空闲，计时结束后用同一条连接再次请求。'
          : '两种模式各请求一次，只取响应头。自动移除查询参数和片段，不切换当前连接。'}</p>
      {(!node && !busy || !available || error) && <p className="wt-note" role="alert" data-issue="true">
        <CircleAlert size={15}/>{error || (!available ? '当前版本暂不支持网站实测。' : '先添加或选择一个可用的公网节点。')}
      </p>}
    </section>
    <Breakdown run={run}/>
    {run && !runningWebsite(run) && <Insight run={run} {...actions}/>}
    <details className="wt-details">
      <summary><ChevronDown size={15}/>实测说明</summary>
      <p>{server ? '请求由 Linux 服务器发出，反映服务器到网站的网络状况。' : '请求由本机独立发出。桌面端在全局模式下仍会应用自定义网站规则。'}
        使用开始实测时的公网节点、网站规则和 DNS 配置。直连规则可能使用本机出口，实测不接管系统代理或 TUN，也不模拟按应用分流和自动选路。</p>
      <p>只测试标准端口的 HTTP 或 HTTPS 公网域名。保留网址路径，移除参数和片段，不发送登录信息，不跟随跳转。
        首次响应耗时从解析域名算到收到第一个字节，包含代理握手开销，不代表整页加载速度。</p>
      <p>空闲实测使用 HTTP/1.1 HEAD 请求。Codex 快捷项测试 chatgpt.com，无法复现登录后的会话和 WebSocket 消息。</p>
    </details>
  </div>;
}
