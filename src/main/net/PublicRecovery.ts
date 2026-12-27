import { getServers } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { createConnection, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { RecoveryReason, RecoveryStage, RecoveryStatus } from '../../types/recovery';
import type { ProxyNode } from '../../types';

export type PublicTarget = Pick<ProxyNode,'server'|'port'|'id'|'type'> & { listener:number; protected:boolean };
type Underlay = { available:boolean; key:string };
type Probe = (target: PublicTarget, online:boolean, signal:AbortSignal)=>Promise<RecoveryStage>;
interface Options {
  target:()=>PublicTarget|undefined;
  publish:(status:RecoveryStatus|undefined)=>void;
  restore:(current:()=>boolean)=>Promise<boolean>;
  read?:()=>Underlay;
  probe?:Probe;
  now?:()=>number;
}

// The fingerprint is process-local. Do not persist interface names, addresses or DNS servers.
export function underlay(interfaces=networkInterfaces(), servers=getServers()): Underlay {
  const paths:string[]=[];
  for(const [name,entries] of Object.entries(interfaces)){
    if(/^(?:bluewing|sing-box|tun\d|tap\d|docker|br-|veth|virbr|vEthernet|VirtualBox|VMware)/i.test(name)) continue;
    for(const ip of entries??[]){
      if(ip.internal||/^(?:169\.254\.|fe[89ab][0-9a-f]:|::1$|0\.0\.0\.0$)/i.test(ip.address))continue;
      paths.push(name+'='+ip.address);
    }
  }
  return {available:paths.length>0,key:paths.sort().join('|')+'#'+servers.join(',')};
}
function reachable(host:string,port:number,signal:AbortSignal,timeout=3300) {
  return new Promise<boolean>(resolve=>{
    const socket=createConnection({host,port,signal,timeout});
    const done=(ok:boolean)=>{socket.destroy();resolve(ok);};
    socket.once('connect',()=>done(true)).once('error',()=>done(false)).once('timeout',()=>done(false));
  });
}
async function addresses(host:string,signal:AbortSignal):Promise<string[]> {
  if(isIP(host))return [host];
  return new Promise(resolve=>{
    const finish=(ips:string[])=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
      resolve(ips);
    };
    const cancel=()=>finish([]);
    const timer=setTimeout(cancel,3400);
    signal.addEventListener('abort',cancel,{once:true});
    lookup(host,{all:true}).then(ips=>finish(ips.map(i=>i.address)),cancel);
  });
}

// This probe never opens an application URL or sends credentials. TCP readiness
// is deliberately labelled as such, not as proof of an authenticated session.
export const probePublic:Probe=async(target,online,signal)=>{
  if(target.protected||signal.aborted)return 'protected';
  const ips=await addresses(target.server.replace(/^\[(.+)\]$/,'$1'),signal);
  if(!ips.length||signal.aborted)return 'dns';
  const udp=['hysteria','hysteria2','tuic','wireguard'].includes(target.type);
  if(!udp){
    let available=false;
    for(const ip of ips.slice(0,3)){
      if(signal.aborted)return 'node';
      if(await reachable(ip,target.port,signal)){available=true;break;}
    }
    if(!available)return 'node';
  }
  if(online&&!signal.aborted&&!await reachable('127.0.0.1',target.listener,signal,1000))return 'listener';
  return udp?'partial':'ready';
};

function identity(t:PublicTarget|undefined){
  return t&&JSON.stringify([t.id,t.server,t.port,t.type,t.listener]);
}

/** Only a previously running public connection can recover. Never replace
 * a running core, restart a VPN-only listener or turn a manual stop into a start. */
export class PublicRecovery {
  private monitor?:NodeJS.Timeout;
  private retry?:NodeJS.Timeout;
  private controller?:AbortController;
  private previous?:Underlay;
  private lastTick=0;
  private handoverUntil=0;
  private armed?:string;
  private generation=0;
  private lost=false;
  private restoring=false;
  private now:()=>number;
  status?:RecoveryStatus;
  constructor(private io:Options){this.now=io.now??Date.now;}
  private read(){
    try{return (this.io.read??underlay)();}
    catch{return {available:false,key:'unavailable'};}
  }
  private send(status?:RecoveryStatus){this.status=status;this.io.publish(status);}
  get restarting(){return this.restoring;}
  start(){
    if(this.restoring)return;
    this.stop();
    this.armed=identity(this.io.target());
    if(!this.armed)return;
    this.previous=this.read();
    this.lastTick=this.now();
    this.monitor=setInterval(()=>this.tick(),5000);
    this.monitor.unref();
  }
  private cancel(){
    ++this.generation;
    clearTimeout(this.retry);
    this.controller?.abort();
    this.controller=undefined;
  }
  stop(){
    this.cancel();
    clearInterval(this.monitor);
    this.monitor=undefined;
    this.armed=undefined;this.previous=undefined;this.lost=false;
    this.handoverUntil=0;
    if(this.status)this.send();
  }
  tick(){
    if(!this.armed||this.restoring)return;
    const state=this.read(),now=this.now();
    const resume=now-this.lastTick>20000;
    this.lastTick=now;
    if(resume||state.key!==this.previous?.key)this.request(resume?'resume':'change',state);
  }
  crashed(){
    if(!this.armed||this.restoring)return;
    this.tick();
    // A crash outside the handover window is not a network failure.
    if(this.now()>=this.handoverUntil||this.armed!==identity(this.io.target())){
      this.stop();return;
    }
    this.lost=true;
    this.request('change');
  }
  request(reason:RecoveryReason='manual',state=this.read()){
    if(!this.armed||this.restoring)return false;
    this.cancel();
    const target=this.io.target();
    if(!target||this.armed!==identity(target)){this.stop();return false;}
    this.previous=state;
    this.lastTick=this.now();
    if(reason!=='manual')this.handoverUntil=this.now()+45000;
    if(target.protected){
      this.send({reason,stage:'protected',at:this.now(),attempt:0});
      if(this.lost)this.stop();
      return false;
    }
    const gen=this.generation;
    this.send({reason,stage:'checking',at:this.now(),attempt:1});
    this.later(gen,reason,1,reason==='manual'?0:1300);
    return true;
  }
  private later(gen:number,reason:RecoveryReason,attempt:number,delay:number){
    this.retry=setTimeout(()=>void this.check(gen,reason,attempt),delay);
    this.retry.unref();
  }
  private async check(gen:number,reason:RecoveryReason,attempt:number){
    const current=()=>{
      if(gen!==this.generation||!this.armed)return false;
      if(this.armed===identity(this.io.target()))return true;
      // A profile edit or explicit change to direct mode invalidates this
      // generation. Do not leave the UI stuck at "checking" indefinitely.
      this.stop();return false;
    };
    if(!current())return;
    const target=this.io.target()!;
    const abort=new AbortController();
    this.controller=abort;
    const result=(stage:RecoveryStage,retry=false)=>this.send({reason,stage,at:this.now(),attempt,retry,literal:!!isIP(target.server)});
    if(target.protected){if(this.lost)this.stop();result('protected');return;}
    const state=this.read();
    if(state.key!==this.previous?.key){this.request('change',state);return;}
    let stage:RecoveryStage='offline';
    if(state.available){
      try{stage=await (this.io.probe??probePublic)(target,!this.lost,abort.signal);}
      catch{stage='node';}
    }
    if(!current())return;
    if(this.io.target()?.protected){if(this.lost)this.stop();result('protected');return;}
    // DNS and TCP can outlast a second handover. A successful probe on the
    // former link is not evidence that the replacement is ready for a start.
    const latest=this.read();
    if(latest.key!==state.key||latest.available!==state.available){this.request('change',latest);return;}
    if(stage==='ready'&&this.lost){
      this.restoring=true;
      let ok=false;
      try{ok=await this.io.restore(()=>current()&&!this.io.target()?.protected);}
      catch{ /* launch failures are logged by the existing owner */ }
      finally{this.restoring=false;}
      if(!current())return;
      this.lost=false;
      if(!ok)this.stop();
      else this.handoverUntil=0;
      result(ok?'restored':'failed');return;
    }
    const retry=attempt<3&&stage!=='ready'&&stage!=='partial'&&stage!=='protected';
    if(retry)this.later(gen,reason,attempt+1,attempt===1?3000:8000);
    else if(this.lost&&stage!=='offline'){
      // No autonomous retry after a definitive failure, e.g. an unsupported UDP probe.
      this.stop();stage='failed';
    }
    result(stage,retry);
  }
}
