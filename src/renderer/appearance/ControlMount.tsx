import React from 'react';
import { DEFAULT_SCENE, type SceneOptions } from '../../types/appearance';
import { hasEarpiece } from '../../utils/appearance';
import { Listener } from './Listener';
import {controlInset,sceneUnit} from './mounts';
import './mounts.css';

type Props = { value:SceneOptions; active:boolean; thumbnail?:boolean; children:React.ReactNode };

// These two background layers have their own aspect ratio and crop. Align
// their foreground details to the control instead of the cropped bitmap.
function Skyline() {
  return <svg viewBox="-40 -40 80 80" className="bw-landmark" aria-hidden="true">
    <path fill="#191832" d="M-36 27H33V174H-36Z"/>
    <path fill="#302449" d="M33 27L43 33V174H33Z"/>
    <path stroke="#795577" strokeWidth="2" d="M-36 28H33L43 34 M-36 34H33"/>
    <path fill="none" stroke="#18182f" strokeWidth="4" d="M-27 2V28M24 3V28M-30 -18V-54"/>
    <path stroke="#ffc2c6" d="M-30 -54V-50"/>
    <path fill="#1e1936" stroke="#905484" d="M-37 -25H30L37 -18V24H-37Z"/>
    <path stroke="#965ba5" d="M-33 -21H29M-32 20H33" opacity=".49"/>
    <g className="bw-window-lights">
      <path fill="none" stroke="#fe9278" strokeWidth="1.4" d="M-33 -21H28L33 -16 M33 20H-33V12"/>
      {Array.from({length:14},(_,i)=><path key={i}
        d={`M-31 ${40+i*8}h60`} opacity={i%3===1?.38:.65} stroke={['#e1b3d4','#ad84fa','#ffad87'][i%3]}
        strokeWidth="2.65" strokeDasharray={['4 6 7 5 4 13','9 9 4 6 4 11','3 8 4 4 5 13'][i%3]} />)}
    </g>
  </svg>;
}

function OrbitalLink() {
  return <svg viewBox="-40 -40 80 80" className="bw-landmark" fill="none" aria-hidden="true">
    <path stroke="#5de9e6" opacity=".43" d="M-168 37 Q-54 -105 0 0 Q36 65 67 27"/>
    <path stroke="#61fff7" opacity=".26" d="M-119 85 Q-2 6 0 0 Q51 -78 60 -14"/>
    <g className="bw-window-lights">
      <path className="bw-orbit-stream" stroke="#abffff" strokeWidth="1.65" strokeDasharray="6 68"
        d="M-168 37 Q-54 -105 0 0 Q36 65 67 27"/>
      <circle cx="-168" cy="37" r="3.4" fill="#acfffb"/>
    </g>
  </svg>;
}

/** The painted scene moves behind this single stationary pointer target. */
export function ControlMount({value,active,thumbnail=false,children}:Props) {
  const headset=hasEarpiece(value);
  const style={'--end':thumbnail && headset?'27cqw':controlInset,'--unit':sceneUnit(value.scene ?? DEFAULT_SCENE,thumbnail),'--fade':(100-value.intensity)/100} as React.CSSProperties;
  return <span className="bw-control-layer" data-headset={headset || undefined}
    data-setting={value.intensity>0 ? value.scene : undefined} style={style}>
    {headset && <Listener active={active} miniature={thumbnail}/>}
    <span className="bw-control-point" data-live={active || undefined}>
      {value.intensity>0 && value.scene==='city' && <Skyline/>}
      {value.intensity>0 && value.scene==='orbit' && <OrbitalLink/>}
      {children}
    </span>
  </span>;
}
