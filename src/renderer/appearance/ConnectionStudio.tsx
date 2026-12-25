import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { Appearance, ConnectionPhase, Details } from '../../types/appearance';
import { buttonPaint, emblemFor, scenes } from '../../utils/appearance';
import { ColorWell } from './ThemeDetails';
import { ConnectEmblem } from './ConnectEmblem';

interface Props {
  value:Appearance;
  dark:boolean;
  preview:(next:Appearance)=>void;
  commit:(next:Appearance)=>void;
  cancel:()=>void;
  phase:ConnectionPhase;
  setPhase:(phase:ConnectionPhase)=>void;
  reduced:boolean;
}
const labels={offline:'未连接',pending:'连接中',online:'已连接'} as const;

export function ConnectionStudio({value,dark,preview,commit,cancel,phase,setPhase,reduced}:Props){
  const symbol=emblemFor(value,dark);
  const info=value.details||{};
  const change=(patch:Details)=>({...value,details:{...info,...patch}});
  const tone=(key:ConnectionPhase,color?:string)=>change({buttons:{...info.buttons,[key]:color}});
  return <div className="bw-theme-details bw-connection-studio">
    <div className="bw-design-label">
      <span>连接图标 · {symbol.button.title}</span>
      <button className="bw-link" type="button" disabled={!info.emblem}
        onClick={()=>commit(change({emblem:undefined}))}>跟随界面</button>
    </div>
    <div className="bw-symbol-list" role="group" aria-label="按钮图标">
      {scenes.map(s=><button key={s.id} data-design={s.id} title={s.button.title+' · '+s.button.motion} aria-label={s.button.title}
        type="button" aria-pressed={s.id===symbol.id} onClick={()=>commit(change({emblem:s.id}))}>
        <ConnectEmblem value={change({emblem:s.id})} dark={dark} phase="online" miniature/>
        <span>{s.button.title}</span>
      </button>)}
    </div>
    <div className="bw-design-label">
      <span>状态配色</span>
      <button className="bw-link" disabled={!Object.values(info.buttons||{}).some(Boolean)}
        onClick={()=>commit(change({buttons:undefined}))}><RotateCcw size={13}/>恢复配色</button>
    </div>
    <div className="bw-emblem-states" role="group" aria-label="连接状态预览">
      {(Object.keys(labels) as ConnectionPhase[]).map(key=>{
        const label=labels[key];
        const {raw}=buttonPaint(value,dark,key);
        return <div key={key}>
          <button type="button" aria-label={'预览'+label} aria-pressed={key===phase} onClick={()=>setPhase(key)}>
            <ConnectEmblem value={value} dark={dark} phase={key}/>
            <span>{label}</span>
          </button>
          <label title={'修改'+label+'颜色 · '+raw.toUpperCase()}>
            <i style={{backgroundColor:raw}}/>{raw.toUpperCase()}
            <ColorWell name={label+'颜色'} value={raw} cancel={cancel}
              preview={color=>{setPhase(key);preview(tone(key,color));}}
              commit={color=>commit(tone(key,color))}/>
          </label>
        </div>;
      })}
    </div>
    <button type="button" className="bw-option" role="switch" aria-label="按钮动效" disabled={reduced}
      aria-checked={!reduced&&info.pulse!==false} onClick={()=>commit(change({pulse:info.pulse===false}))}>
      <strong>按钮动效</strong><span>{reduced?'已减少动态效果':symbol.button.motion}</span><span className="bw-switch"/>
    </button>
    <p>点击预览状态，点色块改色。预览不会连接网络。</p>
  </div>;
}
