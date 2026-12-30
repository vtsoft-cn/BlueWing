import React, { useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Appearance, Details, SurfaceColors } from '../../types/appearance';
import { Segment } from '../components/Segment';
import { Select } from '../components/Select';
import { usePointerDrag } from '../hooks/pointerDrag';
import { createPalette, menuGlass, scenes } from '../../utils/appearance';

type Change<T> = {value:T; preview:(next:T)=>void; commit:(next:T)=>void; cancel:()=>void};

/** Keep native keyboard editing. Only a completed pointer gesture persists
 * the live CSS preview, even if the browser keeps sending input after Esc. */
export function Slider({label,min=0,max=100,suffix='%',value,preview,commit,cancel,disabled}:Change<number> & {
  label:string;min?:number;max?:number;suffix?:string;disabled?:boolean;
}) {
  const editing=useRef<number|undefined>(undefined);
  const pointer=usePointerDrag();
  const interrupted=useRef(false);
  const finish=()=>{
    const next=editing.current;
    if(next===undefined)return;
    editing.current=undefined;
    commit(next);
  };
  const revert=()=>{editing.current=undefined;cancel();};
  return <label className="bw-option bw-intensity"><strong>{label}</strong>
    <input type="range" min={min} max={max} step={1} aria-label={label} value={value} disabled={disabled}
      style={{'--fill': (value - min) / (max - min) * 100 + '%'} as React.CSSProperties}
      onChange={e=>{
        if(interrupted.current)return;
        editing.current=+e.currentTarget.value;
        preview(editing.current);
      }}
      onPointerDown={e=>{
        if(!pointer.begin(e,complete=>{
          if(complete)finish();
          else {interrupted.current=true;revert();}
        })) {e.preventDefault();return;}
        interrupted.current=false;
      }}
      onPointerUp={e=>{if(pointer.held())pointer.release(e);else finish();}}
      onKeyUp={()=>{if(!pointer.held())finish();}}
      onBlur={()=>{if(pointer.held())pointer.cancel();else finish();}}
      onKeyDown={e=>{
        if(e.key==='Escape')revert();
        else if(/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(e.key))interrupted.current=false;
      }} />
    <output>{value}{suffix}</output>
  </label>;
}

export function ColorWell({name,value,preview,commit,cancel}:Change<string>&{name:string}){
  return <input type="color" aria-label={name} value={value}
    onInput={e=>preview(e.currentTarget.value)}
    ref={el=>{if(el)el.onchange=()=>commit(el.value);}}
    onKeyDown={e=>{if(e.key==='Escape')cancel();}}/>;
}
const labels:Record<keyof SurfaceColors,string>={background:'页面底色',panel:'卡片底色',border:'边框颜色',upload:'上行曲线',icon:'图标主色',highlight:'图标辅色'};

export function SurfaceControls({value,dark,preview,commit,cancel}:Change<Appearance> & {dark:boolean}){
  const palette=createPalette(value,dark);
  const info=value.details||{};
  const glass = info.glass ?? {};
  const tint = glass.tint ?? 'theme';
  const customColor = glass.color ?? palette.accent;
  function withDetails(changes:Details):Appearance {
    return {...value,details:{...info,...changes}};
  }
  const slider=(key:'radius'|'thickness'|'shadow',label:string,current:number,max:number,suffix:string)=>(
    <Slider label={label} max={max} suffix={suffix} value={current}
      cancel={cancel}
      preview={n=>preview(withDetails({[key]:n}))} commit={n=>commit(withDetails({[key]:n}))}/>
  );
  return <>
    <section className="bw-glass-options" aria-label="菜单玻璃">
      <div className="bw-option">
        <strong>菜单玻璃</strong>
        <Segment value={tint} aria-label="玻璃颜色">
          {([['theme','主题色'],['none','无色'],['custom','自选']] as const).map(([id, name]) =>
            <button type="button" key={id} aria-pressed={id===tint}
              onClick={() => commit(withDetails({glass:{...glass, tint:id, color:id==='custom'?customColor:glass.color}}))}>{name}</button>)}
        </Segment>
      </div>
      {tint==='custom' && <label className="bw-option bw-glass-color">
        <strong>自选颜色</strong>
        <span>{customColor.toUpperCase()}</span>
        <ColorWell name="菜单玻璃自选颜色" value={customColor} cancel={cancel}
          preview={color=>preview(withDetails({glass:{...glass,color}}))}
          commit={color=>commit(withDetails({glass:{...glass,color}}))}/>
      </label>}
      <Slider label="着色浓度" disabled={tint==='none'} max={menuGlass.maxStrength}
        value={tint==='none'?0:glass.strength??menuGlass.strength} cancel={cancel}
        preview={strength=>preview(withDetails({glass:{...glass,strength}}))}
        commit={strength=>commit(withDetails({glass:{...glass,strength}}))}/>
      <Slider label="雾化程度" max={menuGlass.maxBlur} suffix="px" value={glass.blur??menuGlass.blur} cancel={cancel}
        preview={blur=>preview(withDetails({glass:{...glass,blur}}))}
        commit={blur=>commit(withDetails({glass:{...glass,blur}}))}/>
      <button type="button" className="bw-link" disabled={!info.glass} onClick={()=>commit(withDetails({glass:undefined}))}>
        <RotateCcw size={12}/>恢复玻璃默认值
      </button>
    </section>
    {slider('radius','卡片圆角',palette.radius,28,'px')}
    {slider('thickness','边框粗细',palette.thickness,3,'px')}
    {slider('shadow','卡片阴影',palette.shadow,100,'%')}
  </>;
}

export function ThemeDetails({value,dark,preview,commit,cancel,disabled}:Change<Appearance> & {dark:boolean;disabled:boolean}){
  const palette=createPalette(value,dark);
  const scene=palette.scene;
  const info=value.details||{};
  const scheme=dark?'dark':'light';
  const colors=info[scheme]||{};
  function withDetails(changes:Details):Appearance {
    return {...value,scene:scene.id,details:{...info,...changes}};
  }
  const fallback={background:palette.base,panel:palette.surface,border:palette.border,upload:palette.secondary,icon:palette.icon,highlight:palette.highlight};
  const change=(key:keyof SurfaceColors, color?:string)=> withDetails({[scheme]:{...colors,[key]:color}});
  return <div className="bw-theme-details">
    <div className="bw-option">
      <strong>界面风格</strong>
      <Select ariaLabel="界面风格" value={info.skin||''}
        options={[{label:'跟随背景',value:''},...scenes.map(({id,name})=>({value:id,label:name}))]}
        onChange={skin=>commit({...withDetails({skin:skin||undefined}),accent:undefined})}/>
    </div>
    <div className="bw-wells">
      {(Object.keys(labels) as (keyof SurfaceColors)[]).map(key=>{
        const name=labels[key],color=colors[key]||fallback[key];
        return <div key={key}>
          <label title={name+' · '+color.toUpperCase()}>
            <i style={{backgroundColor:color}}/><span>{name}</span>
            <ColorWell name={name} value={color} cancel={cancel}
              preview={tone=>preview(change(key,tone))} commit={tone=>commit(change(key,tone))} />
          </label>
          {colors[key]&&<button type="button" aria-label={'恢复'+name} title={'恢复'+name} onClick={()=>commit(change(key))}><RotateCcw size={13}/></button>}
        </div>;
      })}
    </div>
    <SurfaceControls value={value} dark={dark} preview={preview} commit={commit} cancel={cancel}/>
    <div className="bw-option">
      <strong>图标动效</strong>
      <Select ariaLabel="图标动效" value={info.effect||''}
        options={[{label:'跟随界面',value:''},...scenes.map(({id,name})=>({value:id,label:name})),{value:'none',label:'静止'}]}
        onChange={effect=>commit(withDetails({effect:effect||undefined}))}/>
    </div>
    <Slider label="动效速度" min={25} max={200} value={info.speed??100} disabled={disabled} cancel={cancel}
      preview={speed=>preview(withDetails({speed}))} commit={speed=>commit(withDetails({speed}))}/>
    <button type="button" role="switch" aria-checked={info.decoration!==false} aria-label="页面装饰"
      className="bw-option" onClick={()=>commit(withDetails({decoration:info.decoration===false}))}>
      <strong>页面装饰</strong><span className="bw-switch"/>
    </button>
    <p>{dark?'深色':'浅色'}模式单独配色，文字对比度自动调整。</p>
  </div>;
}
