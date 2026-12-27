import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { RoutePreview, type PreviewData } from '../../renderer/overview/RoutePreview';
import type { Command, Snapshot } from '../contract';
import { previewPolicy, lookupRules } from './client';
import { Sheet } from './Controls';

export function useWebPreview(data:Snapshot) {
  const [view,set]=useState<PreviewData>();
  const resolve=useRef<((apply:boolean)=>void)|undefined>(undefined);
  const busy=useRef(false);
  const finish=(apply:boolean) => {
    resolve.current?.(apply);
    resolve.current=undefined;
    set(undefined);
  };
  useEffect(()=>()=>resolve.current?.(false),[]);
  const confirm=async(command:Command) => {
    if (!['mode','rule','deleteRule','undo','save'].includes(command.op)) return true;
    if (busy.current || resolve.current) return false;
    busy.current=true;
    try {
      const edit=await previewPolicy(command,data.revision);
      if (JSON.stringify(edit.before)===JSON.stringify(edit.after)) return true;
      return new Promise<boolean>(done=>{
        resolve.current=done;
        set({...edit,ctx:{names:{},hasProxy:!!data.selected},reverting:command.op==='undo',
          running:!!data.startedAt&&!data.vpnOnly});
      });
    } finally {busy.current=false;}
  };
  return {confirm,dialog:view&&<Sheet close={()=>finish(false)}>{dismiss=><>
    <div className="row"><h2 id="dialog-title">{view.reverting?'撤销上次分流更改':'分流预览'}</h2>
      <button className="icon" aria-label="关闭预览" onClick={dismiss}><X/></button></div>
    <RoutePreview view={view} lookup={lookupRules} server/>
    <div className="buttons"><button className="bw-button" onClick={dismiss}>取消</button>
      <button className="bw-primary" onClick={()=>finish(true)}><Check size={15}/>
        {view.reverting?'确认撤销':view.running?'立即应用':'保存配置'}</button></div>
  </>}</Sheet>};
}
