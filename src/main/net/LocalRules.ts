import {execFile} from 'node:child_process';
import {isIP} from 'node:net';
import {isValidDomain} from '../../utils/ip';
import {localRuleFile, STATIC_RULES} from '../core/RuleSources';
import type {RuleMatches} from '../../types/publicPolicy';
import {reservedForTunnel, type TunnelScope} from './WebsitePlan';

const checking = new Map<string, Promise<RuleMatches>>();

// Hosts are never command-line arguments. Neither side accepts a rule path
// from the renderer. This worker only opens the same local SRS as the router.
export async function lookupRules(binary:string, host:unknown, scope?:TunnelScope):Promise<RuleMatches> {
  if (typeof host!=='string' || !host || host!==host.trim() || host.length>253 ||
      (!isIP(host) && !isValidDomain(host))) throw new Error('请输入有效域名或 IP 地址。');
  // A company may have been added since an earlier request for the same host.
  // Re-evaluate its scope before joining a pending public SRS lookup.
  if (scope && reservedForTunnel(host,scope)) return {managed:true};
  const inflight = checking.get(host);
  if (inflight) return inflight;
  if (checking.size >= 3) return Promise.resolve({});
  const tags = STATIC_RULES.filter(tag=>tag.startsWith(isIP(host)?'geoip-':'geosite-'));
  const files = Object.fromEntries(tags.map(tag=>[tag,localRuleFile(tag)]));
  const job = new Promise<RuleMatches>(resolve=>{
    const child=execFile(binary,['tools','local-rules'],
      {windowsHide:true,timeout:5000,maxBuffer:4096,encoding:'utf8'},(error,stdout)=>{
        if (error) return resolve({});
        try {
          const matches=JSON.parse(stdout);
          resolve(Object.fromEntries(tags.filter(tag=>typeof matches?.[tag]==='boolean').map(tag=>[tag,matches[tag]])));
        } catch {resolve({});}
      });
    child.stdin?.on('error',()=>resolve({})).end(JSON.stringify({target:host,files}));
  }).finally(()=>checking.delete(host));
  checking.set(host,job);
  return job;
}
