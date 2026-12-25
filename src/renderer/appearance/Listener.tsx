import React from 'react';
import artwork from './desktop-art/listener.png';

type Props = { active: boolean; miniature?: boolean };

/** The full-size portrait sits behind the shared connection control. */
export function Listener({active,miniature=false}:Props) {
  return <span className="bw-listener-layer" data-live={active} data-mini={miniature}>
    <span className="bw-listener">
      <img src={artwork} alt="" draggable={false}/>
      {!miniature && <svg className="bw-tendrils" viewBox="0 0 1254 1254" aria-hidden="true" fill="none">
        <path className="bw-blue-strand" d="M876 316 C1102 396 1148 234 1292 365" stroke="#679bea" strokeWidth="5"/>
        <path className="bw-light-strand" d="M900 325 C1060 389 1162 266 1276 366" stroke="#b6dfff" strokeWidth="2.6"/>
        <path className="bw-gold-strand" d="M300 119 C168 112 104 277 -46 353" stroke="#ffb65d" strokeWidth="5"/>
      </svg>}
    </span>
  </span>;
}
