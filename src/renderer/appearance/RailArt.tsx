import React, { memo } from 'react';

// A fixed strip under the entire menu. The navigation lens reveals a little
// more of the same drawing as it moves. These contours never track the marker.
const primary = 'var(--bw-accent)';
const secondary = 'var(--bw-upload)';

function Trail({scene}: {scene: string}) {
  switch (scene) {
    case 'aero':
      return <g fill={primary}>
        <path opacity=".75" d="M142 142Q84 269 168 405Q93 269 144 143ZM150 146Q111 253 200 387Q118 250 152 147Z"/>
        <path transform="translate(153 127) rotate(22)"
          d="M0-23Q4-23 4-7L22 5V9L3 4 2 14 8 19V21H-8V19L-2 14-3 4-22 9V5L-4-7Q-4-23 0-23"/>
      </g>;
    case 'letter':
      return <>
        <path d="M206 391C135 390 68 337 127 295S230 226 161 182C127 160 122 123 148 83"
          stroke={primary} strokeWidth="1.5" strokeDasharray="3 6" fill="none"/>
        <g transform="translate(153 72) rotate(-12)">
          <path fill="#fff3df" d="M-20-7L20-12 0 13-4 3Z"/>
          <path fill={secondary} d="M-6 2L20-12 0 6-5 11Z"/>
          <path fill="#789ff8" d="M-5 11L0 6 4 9Z"/>
        </g>
        <g fill={secondary}><circle cx="166" cy="186" r="3"/><circle cx="110" cy="312" r="2"/></g>
      </>;
    case 'matrix':
      return <g stroke={primary} strokeWidth="1.6" fill="none" strokeLinejoin="round">
        <path d="M205 36L147 94V149L190 192V236L143 283V348L176 381M203 55L155 103V144L200 189M191 253L155 289V309M129 177L167 215V240L110 297"/>
        {[ [147,94],[155,144],[129,177],[110,297],[155,309],[176,381] ].map(([x,y])=>
          <circle key={y} fill={y===94||y===309?secondary:primary} cx={x} cy={y} r="3.5"/>)}
      </g>;
    case 'paper':
      return <g fill={primary}>
        <path d="M214 24Q133 107 173 288L178 290Q139 104 214 24"/>
        <path d="M164 129Q138 105 133 53Q155 76 164 129 M166 125Q171 75 197 66Q184 103 166 125M165 134Q119 133 93 95Q149 111 165 134 M168 204Q137 167 114 172Q128 192 168 204 M171 209Q173 163 200 147Q192 186 171 209"/>
        <path d="M168 212Q140 209 126 236Q160 222 168 212" fill={secondary}/>
      </g>;
    case 'warp':
      return <g fill="none" strokeWidth="2" strokeLinejoin="round">
        {[0,1,2,3].map(i=><path key={i} d="M212 15L108 186L210 357" stroke={i%2 ? secondary:primary}
          transform={'translate('+i*14+' 0)'}/>)}
      </g>;
    case 'abyss':
      return <g stroke={primary} strokeWidth="1.6" fill="none" opacity=".85">
        {[[137,51,3],[168,106,15],[150,136,5],[125,225,6],[140,247,3],[173,289,11],[142,349,4],[160,378,6]].map(([x,y,r])=>
          <circle key={y} cx={x} cy={y} r={r}/>)}
        <path d="M159 104q1-6 8-7M167 288q1-4 5-5" stroke="#d2feff"/>
      </g>;
    case 'vinyl':
      return <g stroke={secondary} fill="none">
        {[83,87,101,105,109,128,131].map(r=><circle key={r} cx="238" cy="156" r={r}/>)}
        <circle cx="154" cy="92" r="4" fill={secondary}/>
      </g>;
    case 'alpine':
      return <g stroke={primary} fill="none" strokeWidth="1.5">
        <path d="M99 37L214 169M105 34L220 166M146 90L146 109H133M146 109H160"/>
        <rect x="127" y="109" width="39" height="29" rx="9" fill={secondary}/>
        <path d="M131 124V118Q131 114 136 114H157Q162 114 162 118V124Z" fill="var(--bw-base)" stroke="none"/>
        <path d="M146 113V126"/>
      </g>;
    case 'city':
      return <g fill={secondary}>
        <path fill={primary} d="M133 357V143H156V170H179V76H195V357Z" opacity=".5"/>
        <path stroke={secondary} strokeWidth="4" strokeDasharray="4 8" d="M140 154V205M150 178V264M163 205V301M186 100V196"/>
        <path d="M105 68L156 52 127 67 144 71Z"/>
      </g>;
    case 'eclipse':
      return <g fill={secondary}>
        <path d="M202 54Q144 87 141 165T196 277" fill="none" stroke={primary} strokeWidth="1.5"/>
        <path d="M113 71l3 10 10 3-10 3-3 10-3-10-10-3 10-3zm46 210l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>
        <circle cx="143" cy="144" r="5" fill={primary}/>
        <circle cx="155" cy="228" r="3"/>
      </g>;
    case 'orbit':
      return <g fill={secondary}>
        <path d="M211 47L135 91L177 169L141 227L186 303L170 383" fill="none" stroke={primary} strokeWidth="1.2"/>
        {[[135,91],[177,169],[141,227],[186,303],[170,383]].map(([x,y],i)=>
          <circle key={y} cx={x} cy={y} r={i%2 ? 2:3.5}/>)}
        <path d="M163 36l2 7 7 2-7 2-2 7-2-7-7-2 7-2zm-38 232l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z"/>
      </g>;
  }
  return null;
}

function Horizon({scene}: {scene: string}) {
  switch (scene) {
    case 'aero':
      return <>
        <circle fill={secondary} cx="66" cy="92" r="38"/>
        <path fill="var(--bw-base)" d="M18 92L165 94 14 98ZM24 105L102 107 14 110Z"/>
        <path fill={primary} opacity=".6" d="M0 129H93Q98 118 114 120Q133 83 164 103Q169 72 192 74V244H0Z"/>
        <path fill={primary} d="M0 123Q30 113 40 145Q54 136 69 149Q109 137 120 171Q154 150 192 163V244H0Z"/>
      </>;
    case 'letter':
      return <>
        <circle cx="146" cy="94" r="28" fill="#ffce9e"/>
        <path fill={secondary} opacity=".55" d="M65 152Q67 113 106 116Q121 77 158 104Q187 60 212 89V257H65Z"/>
        <path fill="#9bafff" d="M-8 126Q28 116 51 152Q94 121 122 147Q139 109 172 121Q189 103 216 109V242H-8Z"/>
        <path fill={primary} d="M-5 192Q27 149 72 183Q106 165 125 174Q148 133 196 154V241H-5Z"/>
      </>;
    case 'paper':
      return <>
        <circle fill={primary} cx="128" cy="89" r="32"/>
        <path fill={secondary} opacity=".55" d="M0 82Q40 84 70 122T149 120Q176 97 192 96V243H0Z"/>
        <path fill={secondary} d="M0 127Q37 122 73 150T162 150Q180 138 192 138V243H0Z"/>
        <path fill="var(--bw-base)" opacity=".45" d="M0 177Q32 148 100 180T192 160V243H0Z"/>
      </>;
    case 'alpine':
      return <>
        <circle fill={secondary} cx="56" cy="108" r="23"/>
        <path fill={primary} opacity=".6" d="M-4 146L33 98 62 134 138 48 205 118V247H-4Z"/>
        <path fill={primary} d="M-4 171L31 146 53 159 132 103 145 115 169 101 206 146V247H-4Z"/>
        <path fill={secondary} opacity=".7" d="M-4 165L64 190 88 179 106 190 206 154V247H-4Z"/>
        <path fill="#e9fdff" d="M138 48L101 90 129 77 141 84 148 70 159 82Z"/>
      </>;
    case 'eclipse':
      return <g transform="translate(121 139)">
        <circle fill="#16101f" r="62"/>
        <circle fill="none" stroke={primary} strokeWidth="3" r="63"/>
        <path fill={primary} d="M-62-4A62 62 0 0 1 62 0A67 67 0 0 0-62-4Z"/>
        <path fill="#ffcc76" d="M27-57L45-98 36-52 56-55 40-45 47-31 30-44 0-42Z"/>
        <path stroke={primary} strokeWidth="1.6" d="M-14-73L-19-100M-50-53L-67-71M-71-15L-85-19M-70 15L-101 25M-57 44L-67 54M-34 64L-49 87M54-51L73-69M69-21L85-25M69 23L89 30"/>
      </g>;
    case 'orbit':
      return <g stroke={primary} fill="none" transform="translate(138 195)">
        <circle r="115" strokeWidth="2.5"/>
        <ellipse rx="87" ry="115" transform="rotate(-33)"/>
        <ellipse rx="42" ry="115" transform="rotate(-33)"/>
        <path d="M-115 0Q-46 1 79-81M-86-78Q-12-73 21-113M-98 59Q48 41 112-26"/>
        <circle r="5" cx="-63" cy="-96" fill={primary}/>
      </g>;
    case 'vinyl':
      return <g fill="none">
        <g transform="translate(86 170)" stroke={primary}>
          <circle r="82" strokeWidth="2"/>
          {[40,44,54,57,60,69,72].map(r=><circle r={r} key={r}/>)}
          <circle r="28" strokeWidth="17"/>
          <circle r="4" fill={primary}/>
        </g>
        <g stroke={secondary}>
          <circle cx="169" cy="83" r="10" strokeWidth="3"/>
          <path d="M169 92L159 126 135 149" strokeWidth="4"/>
          <path d="M142 143L132 152" strokeWidth="9"/>
        </g>
      </g>;
    case 'matrix':
    case 'warp':
      return <g fill="none" strokeWidth="2">
        {[0,25,50].map((y,i)=><path transform={'translate(0 '+y+')'} key={i} stroke={i===1?secondary:primary}
          d={scene==='warp'?'M24 210L116 48L208 210Z':'M14 116L119 61L220 116L119 171Z'}/>)}
      </g>;
    case 'abyss':
      return <>
        <path fill={primary} opacity=".6" d="M0 167Q49 132 96 152T194 133V246H0Z"/>
        <path fill={primary} d="M0 185C64 218 141 118 195 176V246H0Z"/>
        <path fill={primary} d="M130 157Q127 98 91 91Q71 83 62 53Q108 55 124 80Q124 53 175 29Q169 63 145 76Q123 86 136 143Z"/>
      </>;
    case 'city':
      return <>
        <circle fill={secondary} cx="98" cy="101" r="37"/>
        <path fill={primary} opacity=".6" d="M-3 110H30V148H45V90H67V139H98V124H143V90H195V248H-3Z"/>
        <path fill={primary} d="M-3 177H18V154H43V175H68V126H92V182H103V117H116V73H128L132 48L136 73H149V155H179V135H197V248H-3Z"/>
        <path stroke={secondary} strokeWidth="3" strokeDasharray="5 4" d="M125 82V141M136 82V123M76 134V158M190 144V179"/>
      </>;
  }
  return null;
}

export const RailArt = memo(function RailArt({scene}: {scene: string}) {
  if (scene === 'minimal') return null;
  return <div className="bw-rail-art">
    <svg viewBox="0 0 192 410" fill="none" focusable="false"><Trail scene={scene}/></svg>
    <svg viewBox="0 0 192 240" fill="none" focusable="false"><Horizon scene={scene}/></svg>
  </div>;
});
