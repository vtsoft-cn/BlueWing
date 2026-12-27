import { useEffect, useRef, useState } from 'react';
import { Camera, Check, CheckCircle2, Images, ScanLine, RotateCcw } from 'lucide-react';
import { FrameCollector, MAX_FRAMES, type SyncBackend, type SyncMode, type SyncPacket, type SyncReview } from '../../../utils/syncCode';
import { startScanning, readImage } from './qrMedia';

export type Scanner = SyncBackend & { camera?:(enabled:boolean)=>Promise<void> };
type Options = { api:Scanner; web:boolean; busy:boolean; saving:(value:boolean)=>void; close:()=>void; done?:()=>void };

function Review({result,mode,choose,web}:{
  result:SyncReview;mode:SyncMode;choose:(mode:SyncMode)=>void;web:boolean;
}) {
  const {conflicts,added,duplicate,skipped,nodes,groups,pairs,warning} =
    mode==='overwrite' && result.overwritePreview ? result.overwritePreview : result;
  const error = mode==='overwrite'?result.overwriteError:result.mergeError;
  return <>
    <div className="bw-sync-row"><strong>确认同步</strong><span>{nodes} 节点 · {groups} 订阅 · {pairs} 组主备</span></div>
    {result.changed && <p role="alert" className="bw-sync-notice">本机配置有变化，请重新核对。</p>}
    <p>新增 {added.length} 项 · 同名或配对冲突 {conflicts.length} 项 · 重复 {duplicate} 项 · 跳过 {skipped} 项</p>
    {!added.length && !conflicts.length && <b>兼容配置已存在，无需重复导入。</b>}
    {!!added.length && <details className="bw-sync-list" open={!conflicts.length}>
      <summary>将新增的配置</summary>
      <ul>{added.map(({label,detail},i)=><li key={i}>{label}<small>{detail}</small></li>)}</ul>
    </details>}
    {!!conflicts.length && <>
      <div className="bw-sync-list"><b>需要处理的冲突</b>
        <ul>{conflicts.map(({label,detail},i)=><li key={i}>{label}<small>{detail}</small></li>)}</ul>
      </div>
      <div className="bw-sync-choices" role="group" aria-label="处理冲突">
        {(['merge','overwrite'] as const).map(m=><button type="button" key={m} aria-pressed={m===mode}
          disabled={!!(m==='merge'?result.mergeError:result.overwriteError)} onClick={()=>choose(m)}>
          <span><b>{m==='merge'?'合并':'覆盖'}</b>
            <small>{m==='merge'?'保留本机，同名项另存一份':'用扫码内容替换冲突项'}</small></span>
          {m===mode&&<Check size={18}/>}</button>)}
      </div>
      {warning && <p>{warning}</p>}
      {(result.overwriteError || result.mergeError) && !error && <p>{result.overwriteError || result.mergeError}</p>}
    </>}
    {error && <p className="bw-sync-error" role="alert">{error}</p>}
    {web && (groups>0 || pairs>0) && <p>网页端保留订阅和主备关系供再次同步，只运行独立节点。</p>}
    <p>保留本机分流、DNS、企业 VPN 和当前连接。只导入来源可信的配置。</p>
  </>;
}

export function ReceiveCode({api,web,busy,saving,close,done}:Options) {
  const [progress,show] = useState<{scanned:number;count:number;nextMissing?:number}>({scanned:0,count:0});
  const [live,setLive] = useState(false);
  const [error,report] = useState('');
  const [reading,scan] = useState(false);
  const [review,preview] = useState<SyncReview>();
  const [mode,choose] = useState<SyncMode>('merge');
  const packet = useRef<SyncPacket|undefined>(undefined);
  const frames = useRef(new FrameCollector());
  const stream = useRef<AbortController|undefined>(undefined);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  function stop() { stream.current?.abort(); setLive(false); }
  function clear() {
    stop(); report(''); preview(undefined); choose('merge'); frames.current.clear();
    packet.current=undefined; show({scanned:0,count:0});
  }
  useEffect(()=>{
    mounted.current=true;
    const hide = ()=>{if (document.hidden) stop();};
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      mounted.current=false;
      stream.current?.abort();
      document.removeEventListener('visibilitychange',hide);
    };
  },[]);

  async function check(value:SyncPacket, previous?:SyncReview) {
    if (previous) saving(true);
    else scan(true);
    report('');
    try {
      const result = await api.receive(value,previous?{mode,revision:previous.revision}:undefined);
      if (!mounted.current) return;
      preview(result);
      if (result.state==='done') {
        packet.current=undefined;
        done?.();
      } else choose(result.mergeError && !result.overwriteError ? 'overwrite':'merge');
    } catch (e) {
      if (!previous) clear();
      report((e as Error).message);
    } finally { if (mounted.current) {saving(false);scan(false);} }
  }
  function accept(text:string) {
    if (packet.current || !mounted.current) return;
    try {
      const result = frames.current.accept(text);
      report(''); show({scanned:result.scanned,count:result.count,nextMissing:result.nextMissing});
      if (!result.packet) return;
      stop();
      packet.current = result.packet;
      frames.current.clear();
      void check(result.packet);
    } catch (e) { report((e as Error).message); }
  }
  async function images(files:File[]) {
    if (!files.length || reading) return;
    if (files.length > MAX_FRAMES) {report('一次最多选择 '+MAX_FRAMES+' 张图片。');return;}
    stop(); scan(true); report('');
    try {
      for (const file of files) {
        let code;
        try { code = await readImage(file); }
        catch (e) {
          if (!mounted.current) return;
          report((e as Error).message);
          continue;
        }
        if (!mounted.current) return;
        if (code) accept(code);
        else report('未识别到同步码，请选择更清晰的图片。');
        if (packet.current) return;
      }
    } finally { if (!packet.current && mounted.current) scan(false); }
  }
  function camera() {
    if (live) {stop();return;}
    report(''); setLive(true);
    const controller = new AbortController();
    stream.current = controller;
    void startScanning(video.current!,controller.signal,accept,()=>{
      stop();report('摄像头连接中断，请重试或从图片识别。');
    },api.camera).catch(e=>{if (!controller.signal.aborted) {stop();report(e.message);} });
  }
  if (review?.state==='done') return <div className="bw-sync-stage" role="status">
    <CheckCircle2 size={36}/><strong>配置已同步</strong>
    <p>新增 {review.added.length} 项{review.conflicts.length>0 && '，'+(mode==='merge'?'合并':'覆盖')+' '+review.conflicts.length+' 项冲突'}。变更将在下次连接时使用。</p>
    <button className="bw-primary" onClick={close}>完成</button>
  </div>;
  if (review) {
    const changes = review.added.length || review.conflicts.length;
    return <section className="bw-sync-column">
      <Review result={review} mode={mode} choose={m=>{if(!busy)choose(m);}} web={web}/>
      {error && <p className="bw-sync-error" role="alert">{error}</p>}
      <div className="bw-sync-actions">
        <button className="bw-button" disabled={busy} onClick={clear}>重新扫描</button>
        {changes ? <button className="bw-primary" disabled={busy || !!(mode==='merge'?review.mergeError:review.overwriteError)}
          onClick={()=>check(packet.current!,review)}>
          {busy?'保存中…':!review.conflicts.length?'确认导入':mode==='merge'?'确认合并':'确认覆盖'}</button> :
          <button className="bw-primary" onClick={close}>完成</button>}
      </div>
    </section>;
  }
  return <section className="bw-sync-column">
    <div className={'bw-sync-stage' + (live?' is-live':'')}>
      <video ref={video} playsInline muted hidden={!live} aria-label="扫码取景"/>
      {!live && <><ScanLine size={44} strokeWidth={1.45}/><b>{reading?'正在识别同步码…':'扫描另一台设备的同步码'}</b>
        <p>在发送端选择「发送 → 生成同步码」</p></>}
    </div>
    <div className="bw-sync-actions">
      <button className="bw-primary" disabled={reading} onClick={camera}>
        <Camera size={16}/>{live?'停止扫描':'打开摄像头'}</button>
      <button className="bw-button" disabled={reading} onClick={()=>input.current?.click()}><Images size={16}/>从图片识别</button>
      <input data-sync-images ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp"
        onChange={e=>{const files = Array.from(e.currentTarget.files||[]);e.currentTarget.value='';void images(files);}}/>
    </div>
    {progress.count > 1 && <div className="bw-sync-row">
      <b role="status">已识别 {progress.scanned} / {progress.count} 张</b>
      <button className="bw-link" disabled={reading} onClick={clear}><RotateCcw size={13}/>重新扫描</button>
    </div>}
    {error && <p className="bw-sync-error" role="alert">{error}</p>}
    <p>{progress.nextMissing ? '还缺第 '+progress.nextMissing+' 张，可继续扫描或从图片补齐。' :
      '多张轮播时请保持对准，也可一次选择多张图片。核对差异并确认后才会写入。'}</p>
  </section>;
}
