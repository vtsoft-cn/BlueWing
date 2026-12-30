import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { VpnDiagnosticReport } from '../../types/corporateVpn';
import { compareAttempts, type Checkpoint } from '../vpn/attemptComparison';

export type AttemptComparison = {
  previous?: VpnDiagnosticReport;
  error?: string;
};

function Column({name, report}: { name:string; report:VpnDiagnosticReport }) {
  const start = new Date(report.steps[0]?.time);
  return <th scope="col" title={report.attempt && '#' + report.attempt}>
    {name}
    {Number.isFinite(start.getTime()) && <small>{start.toLocaleString('zh-CN',{
      month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,
    })}</small>}
  </th>;
}

function Cell({point,files,open,side}: {
  point?:Checkpoint; files:Set<string>; open:(name:string)=>void; side:string;
}) {
  if (!point) return <td className="bw-comparison-absent" aria-label="无记录">—</td>;
  const content = [point.result, point.time!=null && point.time + ' ms'].filter(Boolean).join(' · ') || '已记录';
  const file = point.record;
  return <td data-failed={point.failed || undefined}>
    {file && files.has(file)
      ? <button className="bw-link" aria-label={'查看' + side + '收发 ' + point.label}
          title={'查看' + side + '收发'} onClick={()=>open(file)}>{content}<ArrowUpRight size={13}/></button>
      : content}
  </td>;
}

export function VpnAttemptComparison({current, previous, files, previousFiles, select, selectPrevious}: {
  current: VpnDiagnosticReport;
  previous: VpnDiagnosticReport;
  files:Set<string>;
  previousFiles:Set<string>;
  select:(name:string)=>void;
  selectPrevious:(name:string)=>void;
}) {
  const rows = useMemo(()=>compareAttempts(current,previous),[current,previous]);
  const canInspect = rows.some(({current:a,previous:b}) =>
    (a?.record && files.has(a.record)) || (b?.record && previousFiles.has(b.record)));
  return <div className="bw-attempt-comparison">
    <p>时间从开始连接算起。横线表示没有对应记录。{canInspect && '点带箭头的结果查看收发原文。'}</p>
    <table aria-label="与上次成功的连接对比">
      <thead><tr>
        <th scope="col">连接步骤</th>
        <Column name="本次" report={current}/>
        <Column name="上次成功" report={previous}/>
      </tr></thead>
      <tbody>{rows.map(({current:a,previous:b},index)=>
        <tr key={index} data-different={a && b && a.result!==b.result || undefined}>
          <th scope="row">{(a || b)!.label}</th>
          <Cell point={a} files={files} open={select} side="本次"/>
          <Cell point={b} files={previousFiles} open={selectPrevious} side="上次成功"/>
        </tr>
      )}</tbody>
    </table>
  </div>;
}
