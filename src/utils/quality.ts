import type { Candidate, Comparison, Purpose, QualitySample } from '../types/quality';

export function score(kind:Purpose,row:Candidate) {
  const values=row.samples.filter(s=>!s.failure&&s.stage==='done'&&s.ms&&s.bytes)
    .map(s=>kind==='long'?s.ms!:s.bytes!*8000/s.ms!);
  if (values.length!==2) return;
  return kind==='long'?Math.max(...values):Math.min(...values);
}

export function recommend(run:Comparison) {
  if(!run.endedAt||run.cancelled) return;
  const valid=run.rows.filter(row=>score(run.kind,row)!==undefined);
  if(valid.length<2) return;
  const value=(row:Candidate)=>score(run.kind,row)!;
  const winner=valid.reduce((a,b)=>(run.kind==='long'?value(a)<value(b):value(a)>value(b))?a:b);
  if(valid.some(row=>row!==winner&&value(row)===value(winner)))return;
  return winner;
}
export function metric(kind:Purpose,sample:QualitySample) {
  if(sample.failure) return qualityProblem(sample);
  return kind==='long'?sample.ms+' ms':(sample.bytes!*8/1000/sample.ms!).toFixed(2)+' Mbps';
}
export function qualityProblem(sample:QualitySample) {
  const cause:Record<string,string>={closed:'连接已关闭',http:'HTTP '+sample.status,incomplete:'响应不完整',timeout:'超时',
    private:'目标在受保护范围',blocked:'规则限制',config:'节点配置不可用',cancelled:'已停止',network:'请求失败'};
  const stage:Record<string,string>={prepare:'准备',route:'分流',dns:'解析',connect:'建连',tls:'握手',warm:'预热',long:'复用连接',idle:'空闲',download:'下载',upload:'上传'};
  return (stage[sample.stage]||'测试')+' · '+(cause[sample.failure||'']||'未完成');
}
