import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Loader2, Pause, Play, QrCode, RefreshCw, ShieldAlert } from 'lucide-react';
import { splitFrames, FRAME_INTERVAL, type SyncBackend, type SyncDisplay, type SyncScope } from '../../../utils/syncCode';
import { Segment } from '../Segment';
import { drawCode } from './qrMedia';

const scopes: [SyncScope,string][] = [['all','全部配置'],['current','当前节点'],['subscriptions','仅订阅']];
const scopeNote = {
  all:'包含公网节点、订阅地址和主备配对。',
  current:'包含当前公网节点及配对的备用节点。',
  subscriptions:'只发送订阅地址，在接收端手动更新订阅。',
};

function Code({display,hide}:{display:SyncDisplay;hide:()=>void}) {
  const [frames] = useState(()=>splitFrames(display.packet));
  const [index,select] = useState(0);
  const [playing,play] = useState(frames.length>1);
  const [seconds,setSeconds] = useState(()=>display.packet.expires - Math.floor(Date.now()/1000));
  const [error,report] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const interval = window.setInterval(()=>setSeconds(display.packet.expires - Math.floor(Date.now()/1000)),500);
    return ()=>clearInterval(interval);
  },[display]);
  const expired = seconds <= 0;
  useEffect(()=>{
    if (expired || !canvas.current) return;
    let timer:number, stopped=false;
    drawCode(canvas.current,frames[index]).then(()=>{
      if (!stopped && playing) timer = window.setTimeout(()=>select(i=>(i+1)%frames.length),FRAME_INTERVAL);
    }).catch(()=>{ if (!stopped) report('同步码绘制失败，请重新生成。'); });
    return ()=>{stopped=true;clearTimeout(timer);};
  },[frames,index,playing,expired]);
  if (error || expired) return <div className="bw-sync-stage">
    <Clock3 size={32}/><b>{error || '同步码已过期'}</b>
    <button className="bw-button" onClick={hide}><RefreshCw size={15}/>返回重新生成</button>
  </div>;
  function step(direction:number) { play(false); select((index+direction+frames.length)%frames.length); }
  return <section className="bw-sync-column">
    <div className="bw-sync-row"><strong>{display.nodes} 节点 · {display.groups} 订阅 · {display.pairs} 组主备</strong>
      <span className="bw-sync-time"><Clock3 size={14}/>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span></div>
    <canvas className="bw-sync-code" ref={canvas} aria-label="BlueWing 配置同步码"/>
    {frames.length > 1 && <div className="bw-sync-controls">
      <button aria-label="上一张" onClick={()=>step(-1)}><ChevronLeft size={18}/></button>
      <button onClick={()=>play(!playing)}>{playing?<Pause size={15}/>:<Play size={15}/>}
        {playing?'暂停':'播放'} · {index+1} / {frames.length}</button>
      <button aria-label="下一张" onClick={()=>step(1)}><ChevronRight size={18}/></button>
    </div>}
    <p>{frames.length>1?'保持对准，收齐所有画面后会自动进入确认页。':'用另一台设备打开「扫码同步 → 接收」对准此码。'}</p>
    {!!display.skipped && <p className="bw-sync-notice">已跳过 {display.skipped} 项不兼容配置。</p>}
    <button className="bw-button" onClick={hide}>隐藏同步码</button>
  </section>;
}

export function SendCode({api,web}:{api:SyncBackend;web:boolean}) {
  const [scope,select] = useState<SyncScope>('all');
  const [display,show] = useState<SyncDisplay>();
  const [busy,spin] = useState(false);
  const [error,report] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const epoch = useRef(0);
  useEffect(()=>{
    const hide = () => {
      if (document.hidden) {
        epoch.current++; show(undefined); spin(false);
        if (input.current) input.current.value='';
      }
    };
    document.addEventListener('visibilitychange',hide);
    return ()=>{epoch.current++;document.removeEventListener('visibilitychange',hide);};
  },[]);
  async function generate() {
    const request = ++epoch.current;
    spin(true); report('');
    try {
      const result = await api.generate(scope,input.current?.value);
      if (request===epoch.current && !document.hidden) show(result);
    } catch(e) { if (request===epoch.current) report((e as Error).message); }
    finally {
      if (request===epoch.current) {
        if (input.current) input.current.value='';
        spin(false);
      }
    }
  }
  if (display) return <Code display={display} hide={()=>show(undefined)}/>;
  return <form className="bw-sync-column" onSubmit={e=>{e.preventDefault();if (!busy) void generate();}}>
    <b>选择同步范围</b>
    <Segment value={scope} aria-label="同步范围">
      {scopes.map(([value,name])=><button type="button" key={value} disabled={busy}
        onClick={()=>{select(value);report('');}} aria-pressed={scope===value}>{name}</button>)}
    </Segment>
    <p>{scopeNote[scope]}分流规则、DNS 和企业 VPN 保留在各自设备。</p>
    <div className="bw-sync-notice"><ShieldAlert size={18}/><span>同步码含明文凭据，5 分钟内可导入。仅向自己的设备展示，请勿转发或保存截图。</span></div>
    {web && <label>验证管理密码<input ref={input} required type="password" autoComplete="off" maxLength={128}
      placeholder="输入本机管理密码" disabled={busy}/></label>}
    {error && <p className="bw-sync-error" role="alert">{error}</p>}
    <button type="submit" className="bw-primary" disabled={busy}>
      {busy?<Loader2 className="animate-spin" size={17}/>:<QrCode size={17}/>}生成同步码</button>
  </form>;
}
