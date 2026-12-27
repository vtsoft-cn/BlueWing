import { generateSync, type PortableGroup, type SyncSource } from '../../main/net/SyncPacket';
import { prepareSync } from '../../main/net/SyncPlan';
import { subscriptionUrl, visible } from '../../main/net/Profiles';
import type { SyncChoice, SyncPacket, SyncScope } from '../../utils/syncCode';
import { canPairUdp } from '../../utils/routingPools';
import type { Profile } from './profile';

// The headless core still uses independent nodes only. Portable relationships
// live outside its profile and are never interpreted as URLs to fetch.
export type SavedSync = { groups: PortableGroup[]; pairs: [string,string][] };

export function validSavedSync(p: Profile): boolean {
  const info=p.savedSync;
  if(info===undefined) return true;
  if(!info || !Array.isArray(info.groups) || info.groups.length>128 ||
      !Array.isArray(info.pairs) || info.pairs.length>p.nodes.length) return false;
  const nodes=new Map(p.nodes.map(n=>[n.id,n]));
  const ids=new Set(['default',...nodes.keys()]);
  for(const group of info.groups) {
    if(!group || !visible(group.id) || ids.has(group.id) || !visible(group.name) ||
       group.name.length>100 || !visible(group.url) || group.url.length>8192 || !subscriptionUrl(group.url))
      return false;
    ids.add(group.id);
  }
  const paired=new Set<string>();
  for(const pair of info.pairs) {
    if(!Array.isArray(pair) || pair.length!==2 || paired.has(pair[0])) return false;
    const primary=nodes.get(pair[0]),backup=nodes.get(pair[1]);
    if(!primary || !backup || !canPairUdp(primary,backup)) return false;
    paired.add(pair[0]);
  }
  return true;
}

function source(p: Profile): SyncSource {
  const pairs = new Map(p.savedSync?.pairs);
  const byId = new Map(p.nodes.map(n => [n.id,n]));
  return {
    selected:p.selected,
    subscriptions:(p.savedSync?.groups || []).map(({id,name,url}) => ({
      id,name,url,nodeCount:0,autoUpdate:false,updateIntervalHours:24,lastUpdate:0,status:'idle',
    })),
    nodes:p.nodes.map(n => {
      const backup = byId.get(pairs.get(n.id) || '');
      return backup && canPairUdp(n,backup) ? {...n,protocolFallbackId:backup.id} : n;
    }),
  };
}

export function webCode(p:Profile, scope:SyncScope) {
  return generateSync(source(p),scope);
}

export function webImport(p: Profile, packet: SyncPacket, choice?:SyncChoice) {
  const {review,next} = prepareSync(source(p),packet,choice,true);
  if (!next) return { review };
  const savedSync:SavedSync = {groups:next.subscriptions.map(({id,name,url})=>({id,name,url})), pairs:[]};
  const nodes = next.nodes.map(({protocolFallbackId,...node}) => {
    if (protocolFallbackId) savedSync.pairs.push([node.id,protocolFallbackId]);
    return node;
  });
  const profile:Profile={...p,selected:next.selected,nodes};
  if(savedSync.pairs.length || savedSync.groups.length) profile.savedSync=savedSync;
  else delete profile.savedSync;
  return {review,next:profile};
}
