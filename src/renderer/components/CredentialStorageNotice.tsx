import React, {useEffect, useState} from 'react';

/** A save warning only; no unlock service, migration dialog or recovery workflow. */
export function CredentialStorageNotice() {
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    const api=window.electronAPI;
    if(!api?.settings?.credentialStatus)return;
    let live=true;
    let reading=false;
    const refresh=()=>{
      if(document.hidden || reading || !live) return;
      reading=true;
      void api.settings.credentialStatus().then(status=>{
        if (live) setNotice(status.message);
      }).catch(()=>{}).finally(()=>{reading=false;});
    };
    refresh();
    const timer=setInterval(refresh,10_000);
    document.addEventListener('visibilitychange',refresh);
    const offSettings=api.settings.onSettingsChanged?.(()=>{void refresh();});
    const offNodes=api.nodes.onNodesChanged?.(()=>{void refresh();});
    return()=>{live=false;document.removeEventListener('visibilitychange',refresh);clearInterval(timer);offSettings?.();offNodes?.();};
  },[]);
  return notice?<div role="alert" className="mx-6 mt-2 px-4 py-3 rounded-xl text-sm border border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 no-drag">{notice}</div>:null;
}
