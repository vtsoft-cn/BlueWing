import React from 'react';
import { Check, House, Server } from 'lucide-react';
import { iconStyles, type ConnectionPhase, type IconStyle, type SceneOptions } from '../../types/appearance';
import { presetIcons, scenes } from '../../utils/appearance';
import { Scene } from './Scene';
import { ConnectEmblem } from './ConnectEmblem';
import { ControlMount } from './ControlMount';

type Preset = typeof scenes[number];
export function PresetGallery({current, dark, phase, active, choose}: {
  current: SceneOptions; dark: boolean; phase: ConnectionPhase;
  active: boolean; choose: (preset:Preset)=>void;
}) {
  return <>
    <div className="bw-presets-heading">
      <h3>主题库 <small>{scenes.length} 款</small></h3>
      <span>选择即应用</span>
    </div>
    <div className="bw-presets">
      {scenes.map(item=>{
        const selected=item.id===current.scene;
        const night=selected?dark:item.mode==='dark';
        const look=selected?current:{scene:item.id,intensity:100,ambient:true};
        const state=selected?phase:'online';
        const signal=state==='online' ? (night?nightPreview:dayPreview)
          : {daylight:!night,state:state==='pending'?'connecting' as const:'offline' as const};
        return <button key={item.id} type="button" data-preset={item.id} aria-label={item.name}
          title={item.name+' · '+(night?'深色':'浅色')+' · '+item.motion}
          aria-pressed={selected} onClick={()=>choose(item)}>
          <span className="bw-preview-thumb" style={{background:night?item.night:item.paper}}>
            <span className="bw-preset-stage" aria-hidden="true"
              style={{'--bw-image':look.intensity/100} as React.CSSProperties}>
              {look.intensity>0 && <Scene id={item.id} thumbnail active={active}
                speed={selected?current.details?.speed:undefined} signal={signal}/>}
              <ControlMount value={look} active={false} thumbnail>
                <ConnectEmblem value={look} dark={night} phase={state} miniature/>
              </ControlMount>
            </span>
            {selected && <i><Check size={13} strokeWidth={2.5}/></i>}
          </span>
          <span className="bw-swatch-name">
            {item.name}
            <span className="bw-swatch-pair" aria-hidden="true">
              <i style={{background:night?item.dark:item.light}}/><i style={{background:night?item.altDark:item.altLight}}/>
            </span>
          </span>
        </button>;
      })}
    </div>
  </>;
}
const nightPreview={daylight:false};
const dayPreview={daylight:true};

export function IconStylePicker({value,skin,choose}:{
  value?:IconStyle; skin:string; choose:(style?:IconStyle)=>void;
}) {
  return <div className="bw-icon-choices" role="group" aria-label="界面图标">
    <div className="bw-design-label"><span>界面图标</span>
      <button className="bw-link" type="button" disabled={!value} onClick={()=>choose()}>跟随主题</button>
    </div>
    <div className="bw-icon-samples">
      {(Object.keys(iconStyles) as IconStyle[]).map(id=>
        <button key={id} type="button" data-icons={id} aria-label={iconStyles[id]}
          aria-pressed={(value||presetIcons(skin))===id} onClick={()=>choose(id)}>
          <span aria-hidden="true"><House size={20}/><Server size={20}/></span>
          {iconStyles[id]}
        </button>)}
    </div>
  </div>;
}
