import { CircleAlert, CircleCheck, Clock3, Globe2, LoaderCircle, Route } from 'lucide-react';
import { firstByte, finished, websiteModes, type WebsiteMode, type WebsiteRun } from '../../types/website';
import { modeNames, phases, problem, stages } from '../../utils/websiteResult';
import './website.css';

export const elapsed = (ms?: number) => ms === undefined ? '—' : ms + ' ms';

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

export function WebsitePaths({ run }: { run?: WebsiteRun }) {
  const max = Math.max(1, ...websiteModes.map(mode =>
    phases.reduce((sum, {key}) => sum + (run?.[mode][key] ?? 0), 0)));
  return <>{websiteModes.map(mode => <Path key={mode} run={run} mode={mode} max={max}/>)}</>;
}
