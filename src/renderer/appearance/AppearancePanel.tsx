import { Segment } from '../components/Segment';
import React, { useState } from 'react';
import { ArrowRight, BookmarkPlus, Check, House, Layers, Monitor, Moon, Pipette, Play, RotateCcw, Server, Sun, Trash2, X } from 'lucide-react';
import type { Appearance, ConnectionPhase, SurfaceMode } from '../../types/appearance';
import { confirmDialog } from '../components/ConfirmDialog';
import { toast } from '../components/Toast';
import { ConnectEmblem } from './ConnectEmblem';
import { BackgroundPicker, IllustrationSwitch } from './WindowBackdrop';
import { useWindowPhoto } from './useWindowPhoto';
import { connectionLook } from '../../utils/windowPhoto';
import { ConnectionStudio } from './ConnectionStudio';
import { ControlMount } from './ControlMount';
import { Scene } from './Scene';
import { IconStylePicker, PresetGallery } from './PresetGallery';
import { ColorWell, Slider, ThemeDetails } from './ThemeDetails';
import { createPalette, saveScene, swatches } from '../../utils/appearance';

type Props = {
  value: Appearance;
  preview: Appearance | null;
  onPreview: (v:Appearance|null) => void;
  mode: SurfaceMode;
  dark: boolean;
  onChange: (value: Appearance, mode: SurfaceMode) => Promise<boolean>;
  onHome: () => void;
  onPreviewFlight?: () => void;
  onAdjustPhoto: () => void;
  hidden: boolean;
};

function useMediaMatch(query:string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  React.useEffect(() => {
    const media=matchMedia(query);
    const update=()=>setMatches(media.matches);
    media.addEventListener('change',update);
    update();
    return ()=>media.removeEventListener('change',update);
  }, [query]);
  return matches;
}

function Option({ label, description, checked, disabled, onChange }: {
  label: string; description: string; checked: boolean; disabled?: boolean; onChange: () => void;
}) {
  return <button type="button" className="bw-option" role="switch" aria-checked={checked}
    aria-label={label} disabled={disabled} onClick={onChange}>
    <span><strong>{label}</strong><small>{description}</small></span>
    <span className="bw-switch" />
  </button>;
}

export function AppearancePanel({ value, mode, dark, onChange, onHome, preview, onPreview, onAdjustPhoto, hidden, onPreviewFlight }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [detail,setDetail]=useState('color');
  const [phase,setPhase]=useState<ConnectionPhase>('online');
  const options=preview||value;
  const { scene,skin,accent }=createPalette(options,dark);
  const natural=skin[dark?'dark':'light'];
  const cancel=()=>onPreview(null);
  const update=(change: Partial<Appearance>,nextMode=mode)=>{
    cancel();
    return onChange({...value,scene:scene.id,...change},nextMode);
  };
  const preset = (item: typeof scene) => update({ scene: item.id, accent: undefined, ambient: true, intensity: 100, details: undefined },
    item.mode === 'dark' ? 'dark' : 'light');
  const startTheme = () => {
    const base = scene.name + ' · 自定义';
    const names = new Set(value.saved.map(item => item.name));
    let name = base;
    for (let n = 2; names.has(name); n++) name = base + ' ' + n;
    setDraft(name);
  };
  const save = async () => {
    const name = draft?.trim();
    if (!name) return;
    if (value.saved.some(item => item.name === name) && !await confirmDialog({
      title: '更新同名主题？', message: '将覆盖「' + name + '」的外观设置。', confirmText: '更新',
    })) return;
    if (await onChange(saveScene(value, mode, name), mode)) {
      setDraft(null);
      toast.success('已保存到我的主题');
    }
  };
  const osReduced=useMediaMatch('(prefers-reduced-motion: reduce)');
  const highContrast=useMediaMatch('(forced-colors: active)');
  const motionOff = value.reducedMotion || osReduced;
  const plain=scene.id==='minimal';
  const photo=useWindowPhoto();
  const look = connectionLook(options, photo.hideArt);
  const live = !plain && !hidden && value.ambient && !motionOff && look.intensity > 0;
  const previewPhase=detail==='button'?phase:'online';
  const emblem = <ConnectEmblem value={look} dark={dark} phase={previewPhase}/>;
  return <div className="bw-theme-page" hidden={hidden}>
    <div className="bw-studio">
      <section className="bw-card bw-collection" aria-label="主题预设">
        <button className="bw-preview" type="button" data-handoff={live ? 'dashboard' : undefined} onClick={onHome}
          style={{ '--bw-image': options.intensity / 100, '--preview': accent } as React.CSSProperties}>
          {!hidden && look.intensity > 0 && <Scene key={scene.id} id={scene.id} active={live} speed={options.details?.speed} signal={{daylight:!dark,state:previewPhase==='pending'?'connecting':previewPhase}} />}
          <span className="bw-sample-rail" aria-hidden="true"><House/><Server/><Layers/></span>
          <span className="bw-peek"><small>{scene.id===skin.id?(dark?'深色':'浅色')+' · 当前主题':'界面 · '+skin.name}</small><strong>{scene.name}</strong><span>查看首页 <ArrowRight size={15}/></span></span>
          <ControlMount value={look} active={live}>{emblem}</ControlMount>
        </button>
        <PresetGallery current={look} dark={dark} phase={previewPhase} active={!hidden && !motionOff && options.ambient} choose={preset}/>
        {value.saved.length > 0 && <>
          <h3>我的主题 <small>{value.saved.length} 款</small></h3>
          <div className="bw-saved-list">{value.saved.map(item => <div key={item.name}>
            <button onClick={() => update({ scene: item.scene, accent: item.accent, intensity: item.intensity, ambient: item.ambient, details: item.details }, item.mode)}>
              <i style={{ background: createPalette(item, item.mode === 'dark' || item.mode === 'system' && dark).accent }} />
              <span>{item.name}</span>
            </button>
            <button aria-label={'移除主题 ' + item.name} onClick={async () => {
              if (await confirmDialog({title: '移除这个主题？', message: '将移除「' + item.name + '」，当前外观不受影响。', confirmText: '移除'}))
                await update({saved: value.saved.filter(s => s.name !== item.name)});
            }}><Trash2 size={15}/></button>
          </div>)}</div>
        </>}
      </section>
      <section className="bw-card bw-theme-tools" aria-label="自定义外观">
        <div className="bw-custom-head">
          <Segment aria-label="自定义外观" value={detail}>
            <button aria-pressed={detail==='color'} onClick={()=>setDetail('color')}>配色动效</button>
            <button aria-pressed={detail==='look'} onClick={()=>setDetail('look')}>样式细节</button>
            <button aria-pressed={detail==='button'} onClick={()=>setDetail('button')}>连接按钮</button>
          </Segment>
          <button className="bw-link" onClick={() => preset(scene)}><RotateCcw size={14}/>恢复预设</button>
        </div>
        {detail==='button' ? <ConnectionStudio value={options} dark={dark} preview={onPreview} commit={update} cancel={cancel}
          phase={phase} setPhase={setPhase} reduced={motionOff}/> :
        detail==='look' ? <ThemeDetails value={options} dark={dark} preview={onPreview} commit={update} cancel={cancel} disabled={motionOff}/> :
        <div className="bw-basic-look">
        <div className="bw-option">
          <strong>界面明暗</strong>
          <Segment value={mode} aria-label="界面明暗">
            {([['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '自动', Monitor]] as const).map(([key, label, Icon]) =>
              <button key={key} aria-pressed={mode === key} onClick={() => update({ scene: scene.id }, key)}><Icon size={15}/>{label}</button>)}
          </Segment>
        </div>
        <div className="bw-option">
          <span><strong>主题色</strong><small>{options.accent ? accent.toUpperCase() : '主题默认'}</small></span>
          <div className="bw-colors" role="group" aria-label="主题色">
            {([['主题默认', natural, natural], ...swatches]).map(([name, light, night], i) => {
              const color = dark ? night : light;
              const current = i ? options.accent === color : !options.accent;
              return <button key={name} type="button" aria-label={name} title={name} aria-pressed={current}
                onClick={() => update({accent: i ? color : undefined})}>
                <span style={{background: color}}>{current && <Check size={16} strokeWidth={2.6}/>}</span>
              </button>;
            })}
            <label className="bw-spectrum" title="自选颜色，自动调整文字对比度">
              <Pipette size={17}/>
              <ColorWell name="自选颜色" value={options.accent||natural} cancel={cancel}
                preview={color=>onPreview({...value,accent:color})} commit={color=>update({accent:color})}/>
            </label>
          </div>
        </div>
        <IconStylePicker value={options.details?.iconStyle} skin={skin.id}
          choose={iconStyle=>update({details:{...value.details,iconStyle}})}/>
        <BackgroundPicker onAdjust={onAdjustPhoto}/>
        {photo.active && !plain && <IllustrationSwitch/>}
        {!photo.hideArt && <><Slider label="背景强度" disabled={plain} value={options.intensity} cancel={cancel}
          preview={n=>onPreview({...value,intensity:n})} commit={n=>update({intensity:n})}/>
        <Option label="环境动效" checked={live} disabled={plain || motionOff || options.intensity === 0}
          description={plain?'素简不播放背景动画':motionOff ? '已减少动态效果' : options.intensity === 0 ? '背景已隐藏' : '持续播放 · ' + scene.motion}
          onChange={() => update({ambient: !value.ambient})} /></>}
        <div className="bw-option bw-flight-option">
          <span><strong>飞鸟转场</strong>
            <small>{highContrast ? '高对比度模式下暂停飞行' : motionOff ? '已减少动态效果' : '首页连接或断开时飞向状态图标'}</small>
          </span>
          <button type="button" className="bw-link bw-flight-preview" aria-label="预览飞鸟转场"
            title="预览左上角的飞鸟，不会更改网络连接" onClick={onPreviewFlight} disabled={highContrast || motionOff || !onPreviewFlight}>
            <Play size={12} aria-hidden="true"/>预览
          </button>
          <button type="button" className="bw-flight-toggle" role="switch" aria-label="飞鸟转场"
            aria-checked={!highContrast && !motionOff && value.flight} disabled={highContrast || motionOff} onClick={() => update({flight: !value.flight})}>
            <span className="bw-switch"/>
          </button>
        </div>
        <Option label="减少动态效果" checked={motionOff} disabled={osReduced}
          description={osReduced ? '已跟随系统减少动态效果' : '保留状态文字，停用背景、过渡及路径动画'}
          onChange={() => update({reducedMotion: !value.reducedMotion})} />
        </div>}
        <p className="bw-save-note">更改自动保存，也可将当前搭配另存为主题。</p>
        {draft === null
          ? <button className="bw-primary" onClick={startTheme}><BookmarkPlus size={17}/>保存为我的主题</button>
          : <form className="bw-save-theme" onSubmit={e=>{ e.preventDefault(); void save(); }}>
            <input aria-label="主题名称" autoFocus onFocus={e => e.currentTarget.select()} maxLength={32}
              onKeyDown={e => { if (e.key === 'Escape') setDraft(null); }}
              value={draft} onChange={e=>setDraft(e.target.value)} />
            <button className="bw-primary" disabled={!draft.trim()}>保存</button>
            <button type="button" aria-label="取消保存" onClick={() => setDraft(null)}><X size={18}/></button>
          </form>}
      </section>
    </div>
  </div>;
}
