import React from 'react';
import { ChevronRight, Copy, FileText, GitCompareArrows } from 'lucide-react';
import type { VpnDiagnosticReport, VpnDiagnosticStep, VpnProfile } from '../../types/corporateVpn';
import { VpnAttemptComparison, type AttemptComparison } from './VpnAttemptComparison';
import { toast } from './Toast';

export type VpnLogFocus = {
  profile: VpnProfile;
  attempt?: string;
  discovery?: boolean;
  requests?: boolean;
};

const timeFormat = new Intl.DateTimeFormat('zh-CN', {hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3});

export function clock(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? timeFormat.format(date) : '';
}

function fields(step: VpnDiagnosticStep, row: Record<string,unknown>) {
  switch (step.event) {
    case 'connection-start':
    case 'discovery-start':
      return [row.protocol, row.host && row.host + ':' + row.port, typeof row.retry === 'number' && row.retry > 0 && '重试 ' + row.retry].filter(Boolean);
    case 'resource-report':
      return [row.httpStatus && 'HTTP ' + row.httpStatus, row.contentType,
        row.records != null && row.records + ' 条资源', row.dnsServers != null && row.dnsServers + ' 个 DNS'].filter(Boolean);
    case 'connection-ready':
      return row.resourceRules != null ? [row.resourceRules + ' 条规则'] : [];
    case 'auth-challenge':
    case 'auth-response':
      return [row.kind];
    case 'http-error':
    case 'http-summary':
    case 'http-exchange':
      return [row.method, row.httpStatus || '无响应', row.route,
        row.durationMs != null && row.durationMs + ' ms'].filter(Boolean);
    case 'retry-planned':
      return [row.delayMs + ' ms'];
    default:
      return [row.stage, row.endpoint, row.tunnelStatus && '隧道状态 ' + row.tunnelStatus,
        row.serverCode && row.serverCode !== step.message && '网关代码 ' + row.serverCode,
        !step.message && !row.serverCode && row.code].filter(Boolean);
  }
}

export function VpnRecord({report, openFile, select, available, comparison, compare, previousFiles, selectPrevious}: {
  comparison?: AttemptComparison;
  compare: () => void;
  previousFiles: Set<string>;
  selectPrevious: (name:string) => void;
  report: VpnDiagnosticReport;
  openFile: () => void;
  select: (name:string) => void;
  available: Set<string>;
}) {
  const rows = React.useMemo(()=>report.steps.map(step=>{
    const data = JSON.parse(step.raw);
    return {...step, data, info:fields(step,data).join(' · ')};
  }),[report]);
  const failure = [...rows].reverse().find(row => row.event === 'connection-error' || row.event === 'discovery-error' || row.event === 'policy-error');
  const original = failure?.message || failure?.data.serverCode || failure?.data.code;
  const copy = async (message?: string) => {
    try {
      await navigator.clipboard.writeText(message ?? rows.map(r => r.raw).join('\n'));
      toast.success(message ? '已复制原文' : '已复制当前操作的阶段记录');
    } catch { toast.error('复制失败，可展开阶段选择文本'); }
  };
  const first = rows[0];
  const last = rows.at(-1);
  return <div className="bw-vpn-record" tabIndex={0} aria-label="连接过程">
    <div className="bw-record-heading">
      <div>
        <h4>{comparison?.previous ? '连接对比' : first?.event === 'discovery-start' ? '获取登录方式' : '连接过程'}</h4>
        <small>{[first?.time && new Date(first.time).toLocaleDateString('zh-CN'),
          first && clock(first.time), last?.elapsedMs != null && last.elapsedMs+' ms',
          report.attempt && '#'+report.attempt].filter(Boolean).join(' · ')}</small>
      </div>
      {!!rows.length && <button className="bw-link" onClick={()=>copy()}><Copy size={14}/>{comparison?.previous ? '复制本次记录' : '复制记录'}</button>}
      <button className="bw-link" onClick={openFile}><FileText size={14}/>打开日志文件</button>
    </div>
    {!rows.length ? <p className="bw-quiet">{report.attempt ? '当前文件中未找到这次操作的阶段记录。' : '此接入尚无连接记录。'}</p> : <>
      {failure && <div className="bw-record-failure">
        <div>
          <strong>{failure.title}</strong>
          <small>{failure.info}</small>
          {original && <button className="bw-link" onClick={()=>copy(original)}><Copy size={13}/>复制原文</button>}
        </div>
        <pre>{original}</pre>
      </div>}
      {failure && report.previousSuccess && <div className="bw-comparison-control">
        <button className="bw-link" onClick={compare} aria-pressed={!!comparison}>
          <GitCompareArrows size={15}/>{comparison ? '返回本次过程' : '对比上次成功'}
        </button>
        {comparison && !comparison.previous && (comparison.error
          ? <span role="alert">{comparison.error}</span> : <span role="status">正在读取上次记录…</span>)}
      </div>}
      {report.partial && <p role="status">仅显示当前可读取的部分记录。完整文件可从右上角打开。</p>}
      {comparison?.previous ? <VpnAttemptComparison current={report} previous={comparison.previous}
        files={available} previousFiles={previousFiles} select={select} selectPrevious={selectPrevious}/> : <ol>
        {rows.map((step, i) => {
          const record = step.record;
          const warning = step.event.endsWith('-error') || step.event === 'timeout';
          return <li key={i} data-warning={warning || undefined}>
            <details>
              <summary>
                <time dateTime={step.time} title={step.time}>{clock(step.time)}</time>
                <div><b>{step.title}</b>{step.info && <small>{step.info}</small>}</div>
                {step.deltaMs != null && <small>+{step.deltaMs} ms</small>}
                <ChevronRight size={14}/>
              </summary>
              <pre>{JSON.stringify(step.data,null,2)}</pre>
            </details>
            {record && (available.has(record)
              ? <button className="bw-link" onClick={()=>select(record)}>查看收发</button>
              : <small>无可用报文</small>)}
          </li>;
        })}
      </ol>}
    </>}
  </div>;
}
