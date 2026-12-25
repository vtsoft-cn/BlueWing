import React from 'react';
import type { ConnectionPhase, SceneOptions } from '../../types/appearance';
import { buttonPaint } from '../../utils/appearance';

type Props = { value: SceneOptions; dark: boolean; phase: ConnectionPhase; miniature?: boolean };

/** A purely visual component shared by the dashboard, preview and picker.
 * The caller owns the real connection action. All paths come from the
 * bundled artwork catalog, never a user-supplied SVG. */
export const ConnectEmblem = React.memo(function ConnectEmblem({value,dark,phase,miniature}:Props){
  const {shell,emblem,ring,face,glyph,trim,paper}=buttonPaint(value,dark,phase);
  const {frame,icon,detail}=emblem.button;
  const embedded=value.intensity>0 && value.scene!=='minimal';
  const inset=embedded ? 14 : 22;
  const animate=value.details?.pulse===false ? false : miniature ? 'hover' : true;
  const style={
    '--ring':ring,'--face':face,'--glyph':glyph,'--trim':trim,'--rim':paper,
    '--pace':100/(value.details?.speed||100),
  } as React.CSSProperties;
  return <span className="bw-power-face" data-shell={shell.id} aria-hidden="true" data-symbol={emblem.id}
    data-embedded={embedded || undefined} data-phase={phase} data-animated={animate} data-mini={!!miniature} style={style}>
    <svg className="bw-emblem" viewBox="0 0 80 80" strokeLinejoin="round" strokeLinecap="round" fill="none">
      {!embedded && <g className="bw-emblem-plate">
        <path d={frame} className="bw-emblem-base"/>
        <path d={frame} className="bw-emblem-rim"/>
        {phase==='online' && !miniature && <path d={frame} className="bw-emblem-trim" pathLength="100"/>}
        {!miniature && phase!=='offline' && <path d={frame} className="bw-emblem-glint" pathLength="100"/>}
      </g>}
      <svg x={inset} y={inset} width={80-inset*2} height={80-inset*2} viewBox="0 0 32 32" overflow="visible">
        <g className="bw-symbol-ink" key={emblem.id} stroke="var(--glyph)" strokeWidth="2.25">
          <path d={icon} className="bw-symbol-main" pathLength="100"/>
          <path d={detail} className="bw-symbol-detail" strokeWidth="1.85" pathLength="100"/>
          {!miniature && <path d={icon} className="bw-rest-trace" pathLength="100"/>}
        </g>
      </svg>
      {emblem.id==='orbit' && !embedded && !miniature && <g className="bw-satellite">
        <circle cx="40" cy="4.5" r="4.2" fill="var(--ring)" stroke="var(--rim)" strokeWidth="1.7"/>
      </g>}
    </svg>
  </span>;
});
