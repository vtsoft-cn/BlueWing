import { useLayoutEffect, useRef, useState } from 'react';
import { QrCode, ScanLine, Send, X } from 'lucide-react';
import { useModalExit } from '../../hooks/useModalExit';
import { Segment } from '../Segment';
import { Portal } from '../Portal';
import { ReceiveCode, type Scanner } from './ReceiveCode';
import { SendCode } from './SendCode';

type Props = { api:Scanner; web?:boolean; done?:()=>void; disabled?:boolean };

function SyncDialog({api,web=false,done,close}:Props & {close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sending,send] = useState(false);
  const [busy,saving] = useState(false);
  const {exiting,requestClose} = useModalExit(close);
  useLayoutEffect(()=>{
    const dialog = ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className="bw-card bw-sync no-drag" aria-labelledby="bw-sync-title"
      data-exiting={exiting||undefined} onCancel={e=>{e.preventDefault();if(!busy)requestClose();}}
      onKeyDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();if(!busy&&e.target===ref.current)requestClose();}}
      onDragOver={e=>{e.preventDefault();e.stopPropagation();}} onDrop={e=>{e.preventDefault();e.stopPropagation();}}>
    <div inert={exiting} className="bw-sync-column">
      <div className="bw-sync-row">
        <h2 id="bw-sync-title"><QrCode size={20}/>扫码同步</h2>
        <button aria-label="关闭扫码同步" className="bw-sync-close" disabled={busy} onClick={requestClose}><X size={19}/></button>
      </div>
      <Segment value={sending} aria-label="同步方向">
        <button aria-pressed={!sending} disabled={busy} onClick={()=>send(false)}><ScanLine size={16}/>接收</button>
        <button aria-pressed={sending} disabled={busy} onClick={()=>send(true)}><Send size={16}/>发送</button>
      </Segment>
      <div className="bw-sync-pane" key={String(sending)}>
        {sending ? <SendCode api={api} web={web}/> :
          <ReceiveCode api={api} web={web} busy={busy} saving={saving} close={requestClose} done={done}/>}
      </div>
    </div>
  </dialog>;
}

export function SyncButton(props:Props) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" className="bw-button bw-sync-button" disabled={props.disabled}
      onClick={()=>setOpen(true)}><QrCode size={16}/>扫码同步</button>
    {open && <Portal><SyncDialog {...props} close={()=>setOpen(false)}/></Portal>}
  </>;
}
