import { useEffect, useState } from 'react';
import type { RuleMatches, RuleLookup } from '../../types/publicPolicy';

// A completed response belongs only to the exact target checked. No history,
// cross-tab cache, or request for each character of a pasted address.
export function useRuleLookup(host?:string, lookup?:RuleLookup) {
  const [result,set]=useState<{host:string; matches:RuleMatches}>();
  useEffect(()=>{
    set(undefined);
    if (!host || !lookup) return;
    let current = true;
    void lookup(host).catch(()=>({unavailable:true})).then(matches=>{ if(current)set({host,matches}); });
    return ()=>{current=false;};
  },[host,lookup]);
  return !host||!lookup ? undefined : result?.host===host ? result.matches : null;
}
