import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { purposes, type Candidate, type Comparison, type QualityInput, type QualitySample } from '../../types/quality';
import { qualityPayload, WebsiteError, type WebsiteContext } from './WebsitePlan';
import { nodeKey } from './Profiles';
import { recommend } from '../../utils/quality';
import { underlay } from './PublicRecovery';

type Job = {run:Comparison; stop:AbortController; expiry?:NodeJS.Timeout; keys:string[]; link:string};
const version = (node:WebsiteContext['nodes'][number]) =>
  createHash('sha256').update(nodeKey(node)).digest('hex');
const error = (failure:string):QualitySample => ({stage:'prepare',failure});

export function parseMeasurement(output:string,kind:QualityInput['kind']|'check'):QualitySample {
  const {stage,failure,bytes,ms,status}=JSON.parse(output);
  if (!['dns','connect','tls','warm','idle','long','download','upload','check','done','prepare','route'].includes(stage)) throw Error();
  if (status!==undefined&&(!Number.isInteger(status)||status<100||status>599)) throw Error();
  if (failure && ['closed','http','incomplete','timeout','private','blocked','config','cancelled','network'].includes(failure))
    return {stage,failure,status};
  if (failure || stage!=='done'||!Number.isSafeInteger(ms)||ms<1||ms>93000||!status||status<200||status>=300||
    bytes!==({long:1,check:1,download:1048576,upload:524288})[kind])throw Error();
  return {stage,bytes,ms,status};
}

// Each sample runs in a fresh box with no listeners. Commands contain no
// credentials. Stop the child on sign-out, cancellation, timeout or app exit.
export function measure(binary:string,payload:string,kind:QualityInput['kind']|'check',signal:AbortSignal) {
  return new Promise<QualitySample>(resolve=>{
    if(signal.aborted)return resolve(error('cancelled'));
    const child=spawn(binary,['tools','quality'],{windowsHide:true,stdio:['pipe','pipe','ignore'],
      env:{PATH:process.env.PATH,HOME:process.env.HOME,SystemRoot:process.env.SystemRoot,
        USERPROFILE:process.env.USERPROFILE,TEMP:process.env.TEMP,TMP:process.env.TMP,
        ENABLE_DEPRECATED_LEGACY_DNS_ADDRESS_FILTER:'true',ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER:'true'}});
    let output='',failure='';
    const finish=(reason:string)=>{ failure=reason; child.kill('SIGKILL'); };
    const cancel=()=>finish('cancelled');
    signal.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(()=>finish('timeout'),kind==='long'?95000:kind==='check'?25000:42000);
    child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.length>2048)finish('config');});
    child.on('error',()=>{failure='config';});
    child.once('close',()=>{
      clearTimeout(timer);signal.removeEventListener('abort',cancel);
      try{resolve(failure?error(failure):parseMeasurement(output,kind));}
      catch{resolve(error('config'));}
    });
    child.stdin.on('error',()=>finish('config')).end(payload);
  });
}

export class QualityTests {
  private jobs = new Map<symbol,Job>();
  constructor(private probe:typeof measure=measure, private currentLink=()=>underlay().key){}

  private stop(job:Job) {
    job.run.cancelled=true;
    job.run.endedAt??=Date.now();
    job.stop.abort();
    for(const row of job.run.rows)row.running=false;
  }
  // Measurements taken on different networks are not comparable. Keep the
  // completed samples for inspection but never act on them after a handover.
  private sameLink(job:Job) {
    if(job.stop.signal.aborted)return false;
    try { if(this.currentLink()===job.link)return true; }
    catch { /* An unavailable network identity cannot validate a recommendation. */ }
    job.run.networkChanged=true;
    this.stop(job);
    return false;
  }

  start(owner:symbol,input:QualityInput,ctx:WebsiteContext) {
    if ([...this.jobs.values()].some(j=>!j.run.endedAt)) throw new WebsiteError('正在对比线路，请稍后再试。');
    if (!input || typeof input.kind!=='string'|| !Object.hasOwn(purposes,input.kind)||!Array.isArray(input.ids)||
        input.ids.length<1||input.ids.length>3||new Set(input.ids).size!==input.ids.length||
        input.ids.some(id=>typeof id!=='string')) throw new WebsiteError('请选择一至三个不同节点。');
    const {kind,ids}=input;
    const plans=ids.map(id=>qualityPayload(ctx,id,kind));
    const run:Comparison={id:randomUUID(),kind,startedAt:Date.now(),
      rows:ids.map(id=>({id,name:ctx.nodes.find(n=>n.id===id)!.name,samples:[],running:false}))};
    let link:string;
    try {link=this.currentLink();}
    catch {throw new WebsiteError('无法确定当前网络，请检查网络后重试。');}
    const job:Job={run,link,stop:new AbortController(),keys:ids.map(id=>version(ctx.nodes.find(n=>n.id===id)!))};
    this.clear(owner);
    this.jobs.set(owner,job);
    job.expiry=setTimeout(()=>this.clear(owner),10*60_000).unref();
    const sample=async(row:Candidate,i:number)=>{
      if(!this.sameLink(job))return;
      row.running=true;
      const value=await this.probe(ctx.binary,plans[i],kind,job.stop.signal).catch(()=>error('config'));
      if(this.sameLink(job))row.samples.push(value);
      row.running=kind==='long'&&!job.stop.signal.aborted&&row.samples.length<2;
    };
    const collect=async()=>{
      // Concurrent idle periods are harmless. Interleave byte transfers so
      // candidates never contend with each other for the same uplink.
      if(kind==='long')await Promise.all(run.rows.flatMap((row,i)=>[sample(row,i),sample(row,i)]));
      else for(let pass=0;pass<2;pass++)for(const [i,row] of run.rows.entries())await sample(row,i);
      run.endedAt??=Date.now();
    };
    void collect();
    return structuredClone(run);
  }
  read(owner:symbol,id:string,stop=false){
    const job=this.jobs.get(owner);
    if(!job||job.run.id!==id)throw new WebsiteError('本次对比已结束，请重新测试。');
    if(stop&&!job.run.endedAt)this.stop(job);
    else this.sameLink(job);
    return structuredClone(job.run);
  }
  // Results can outlive a subscription refresh. Verify the entire shortlist,
  // even when an edited node kept its old name and ID. No keys leave this process.
  accepts(owner:symbol,comparison:string,choice:string,nodes:WebsiteContext['nodes']){
    const job=this.jobs.get(owner);
    return !!job && job.run.id===comparison && this.sameLink(job) && recommend(job.run)?.id===choice &&
      job.run.rows.every((row,i)=>{
        const n=nodes.find(candidate=>candidate.id===row.id);
        return n && !n.credentialsUnavailable && row.name===n.name && job.keys[i]===version(n);
      });
  }
  clear(owner:symbol){
    const job=this.jobs.get(owner);
    if(!job)return;
    clearTimeout(job.expiry);
    job.stop.abort();
    this.jobs.delete(owner);
  }
  dispose(){for(const owner of this.jobs.keys())this.clear(owner);}
}
