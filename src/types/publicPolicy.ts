import type { AppRule, AppSettings, DnsConfig, RouteRule } from './index';

export type PublicPolicy = {
  mode:AppSettings['routingMode']; adaptive:boolean;
  sites:RouteRule[]; apps:AppRule[]; dns:DnsConfig;
};
export type PreviousPolicy = {id:string; before:PublicPolicy};
export type PolicyView = {
  live:PublicPolicy; saved:PublicPolicy; previous?:PreviousPolicy;
  names:Record<string,string>; hasProxy:boolean;
};
export type PolicyEdit = Partial<PublicPolicy> | {undo:string};
export type RuleMatches = Partial<Record<string,boolean>> & {managed?:boolean; unavailable?:boolean};
export type RuleLookup = (host:string)=>Promise<RuleMatches>;
