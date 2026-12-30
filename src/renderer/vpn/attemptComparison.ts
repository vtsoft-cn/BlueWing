import type { VpnDiagnosticReport } from '../../types/corporateVpn';

export type Checkpoint = {
  event: string;
  label: string;
  result: string;
  time?: number;
  failed: boolean;
  record?: string;
};

export type ComparedStep = {
  current?: Checkpoint;
  previous?: Checkpoint;
};

function elapsed(ms: unknown) {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

function checkpoints(report: VpnDiagnosticReport, previous: boolean) {
  const points: Checkpoint[] = [];
  for (const step of report.steps) {
    const {event,title,record,elapsedMs} = step;
    const data = JSON.parse(step.raw);
    let label = title;
    let result = '';
    switch (event) {
      case 'connection-start':
        if (data.loginDomain) points.push({event:'domain',label:'登录域 / HUB',result:String(data.loginDomain),failed:false});
        if (data.authMethod) points.push({event:'method',label:'登录方式',result:String(data.authMethod),failed:false});
        continue;
      case 'http-summary':
      case 'http-exchange':
      case 'http-error': {
        const verb = String(data.method || 'HTTP').toUpperCase();
        const path = String(data.route || '');
        // The same request may be a header-only step in one attempt and a
        // saved response in the other. Neither status nor duration defines it.
        label = (verb + ' ' + path).trim();
        points.push({
          label, event:'http', record, failed:event==='http-error',
          result:data.httpStatus ? 'HTTP ' + data.httpStatus : '无响应',
          time:elapsed(elapsedMs),
        });
        continue;
      }
      case 'runtime-ready':
      case 'routing-ready':
      case 'gateway-ready':
      case 'auth-start':
      case 'auth-accepted':
      case 'tunnel-ready':
      case 'probe-success':
      case 'connection-ready':
        break;
      case 'interface-selected':
        result = String(data.interfaceName || data.interface || '');
        break;
      case 'auth-challenge':
      case 'auth-response':
        result = String(data.kind || '');
        break;
      case 'resource-report':
        result = [data.httpStatus && 'HTTP ' + data.httpStatus,
          data.records != null && data.records + ' 条资源'].filter(Boolean).join(' · ');
        break;
      case 'resources':
        result = data.resourceRules != null ? data.resourceRules + ' 条规则' : '';
        break;
      case 'timeout':
      case 'connection-error':
        result = String(data.stage || data.serverCode || data.code || '');
        break;
      default:
        continue;
    }
    points.push({event,label,result,time:elapsed(elapsedMs),failed:event==='connection-error' || event==='timeout'});
    // A later drop must not be confused with a failed sign-in. For a prior
    // success, compare only up to the point at which it became usable.
    if (event==='connection-error' || (previous && event==='connection-ready')) break;
  }
  return points;
}

function sameStep(a: Checkpoint, b: Checkpoint) {
  return a.event === b.event && (a.event !== 'http' || a.label === b.label);
}

// Preserve order when a gateway asks for another factor or repeats a call.
// Each input is capped at 160 stages by the reader. LCS avoids pairing a
// response with a different request merely because they have the same index.
export function compareAttempts(current: VpnDiagnosticReport, previous: VpnDiagnosticReport): ComparedStep[] {
  const a=checkpoints(current,false), b=checkpoints(previous,true);
  const common = Array.from({length:a.length + 1},()=>new Uint16Array(b.length + 1));
  for(let i=a.length-1;i>=0;i--) {
    for(let j=b.length-1;j>=0;j--) {
      common[i][j] = sameStep(a[i],b[j]) ? common[i+1][j+1]+1 : Math.max(common[i+1][j],common[i][j+1]);
    }
  }
  const result: ComparedStep[] = [];
  let i=0,j=0;
  while(i<a.length || j<b.length) {
    if (i<a.length && j<b.length && sameStep(a[i],b[j])) result.push({current:a[i++],previous:b[j++]});
    else if (j===b.length || (i<a.length && common[i+1][j]>=common[i][j+1])) result.push({current:a[i++]});
    else result.push({previous:b[j++]});
  }
  return result;
}
