import { ArrowLeft, Crosshair, X } from 'lucide-react';
import type { ReportCheck } from './ConnectionReport';
import './diagnostic-match.css';

// The check carries a parsed origin only. Never hand a pasted URL's path,
// query string, or fragment to another page.
export type DiagnosticMatch = {
  page: 'routing' | 'dns';
  id: string;
  check: ReportCheck;
};

export function focusDiagnosticMatch(area: HTMLElement) {
  const row = area.querySelector<HTMLElement>('[data-diagnostic-match]');
  if (!row) return;
  const bounds = area.getBoundingClientRect();
  const target = row.getBoundingClientRect();
  // Skip the intervening rows when opening an off-screen match. A short
  // local highlight shows the destination without animating a long scroll.
  if (target.top < bounds.top + 8 || target.bottom > bounds.bottom - 8) {
    row.scrollIntoView({behavior: 'instant', block: 'center'});
  }
  row.focus({preventScroll:true});
}

export function DiagnosticReturn({match, present, back, clear, locate}: {
  match: DiagnosticMatch; present: boolean; back: () => void; clear: () => void; locate: () => void;
}) {
  const label = match.page === 'dns' ? '地址映射' : '网站规则';
  return <aside className="bw-diagnostic-return" aria-label="诊断定位">
    <button className="bw-link" onClick={back}><ArrowLeft size={14}/>返回诊断</button>
    <span role="status"><b>{match.check.destination.host}</b>
      {present ? ' · ' + label : ' · 当前配置中已找不到这条' + label}</span>
    {present && <button className="bw-link" onClick={locate}><Crosshair size={14}/>定位</button>}
    <button className="bw-link" aria-label="结束定位" title="结束定位" onClick={clear}><X size={14}/></button>
  </aside>;
}
