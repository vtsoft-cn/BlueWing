import { useEffect, useLayoutEffect, useState } from 'react';
import { ChevronRight, Moon, RotateCcw, Sun, X } from 'lucide-react';
import type { Appearance, SurfaceMode } from '../../types/appearance';
import { DEFAULT_SCENE, defaultAppearance } from '../../types/appearance';
import { getScene, normalizeAppearance } from '../../utils/appearance';
import { applyAppearance } from '../../renderer/appearance/applyAppearance';
import { ControlMount } from '../../renderer/appearance/ControlMount';
import { ConnectEmblem } from '../../renderer/appearance/ConnectEmblem';
import { IconStylePicker, PresetGallery } from '../../renderer/appearance/PresetGallery';
import { SurfaceControls } from '../../renderer/appearance/ThemeDetails';
import { Scene } from '../../renderer/appearance/Scene';
import { BrandMark } from '../../renderer/components/BrandMark';
import { Segment } from '../../renderer/components/Segment';
import { Sheet, Switch } from './Controls';

const storageKey = 'bluewing.web.appearance';
const modes = { system: '跟随系统', light:'浅色', dark:'深色' } as const;
type Look = { value: Appearance; mode: SurfaceMode };
const defaults = (): Look => ({ value: defaultAppearance(), mode: 'system' });
function load(): Look {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved) return {
      value: normalizeAppearance(saved.value),
      mode: saved.mode === 'light' || saved.mode === 'dark' ? saved.mode : 'system',
    };
  } catch { /* Storage can be disabled in a private browsing session. */ }
  return defaults();
}

export function useMedia(query: string) {
  const [matches, set] = useState(() => matchMedia(query).matches);
  useLayoutEffect(() => {
    const media = matchMedia(query);
    const check = () => set(media.matches);
    check();
    media.addEventListener('change', check);
    return () => media.removeEventListener('change', check);
  }, [query]);
  return matches;
}

// Appearance is a browser preference, never a write to the Linux proxy profile.
export function useAppearance() {
  const [look, set] = useState(load);
  const { value, mode } = look;
  const night = useMedia('(prefers-color-scheme: dark)');
  const systemReduced = useMedia('(prefers-reduced-motion: reduce)');
  const dark = mode === 'system' ? night : mode === 'dark';
  useLayoutEffect(() => applyAppearance(value, dark), [value, dark]);
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(look)); } catch { /* Keep it for this visit. */ }
  }, [look]);
  const update = (patch: Partial<Appearance>, modeOverride = mode) => {
    set({value: normalizeAppearance({...value, ...patch}), mode: modeOverride});
  };
  return { value, mode, dark, update, systemReduced, reset: () => set(defaults()) };
}

export type Theme = ReturnType<typeof useAppearance>;

export function Brand({compact = false}: {compact?: boolean}) {
  return <div className="bw-brand">
    <BrandMark size={compact ? 30 : 35}/>
    <h1>BlueWing{!compact && <span>Connect</span>}</h1>
  </div>;
}

export function ThemeButton({theme}: {theme: Theme}) {
  return <button className="icon" type="button" title={theme.dark ? '切换浅色' : '切换深色'}
    onClick={() => theme.update({}, theme.dark ? 'light' : 'dark')}>
    {theme.dark ? <Sun/> : <Moon/>}
  </button>;
}

export function ThemeMode({theme}: {theme: Theme}) {
  return <Segment value={theme.mode} aria-label="显示模式" className="options">
    {(Object.keys(modes) as SurfaceMode[]).map(mode =>
      <button type="button" key={mode} aria-pressed={theme.mode === mode}
        onClick={() => theme.update({}, mode)}>{modes[mode]}</button>)}
  </Segment>;
}

export function AppearanceCard({theme, edit}: {theme: Theme; edit: () => void}) {
  const {value, dark, mode} = theme;
  const scene = getScene(value.scene, dark);
  return <section className="bw-card panel look-card">
    <button className="look-open" type="button" onClick={edit} aria-label="主题与动效" aria-haspopup="dialog">
      <span className="bw-preset-stage">
        <Scene id={scene.id} thumbnail signal={{daylight: !dark, state: 'online'}}/>
        <ControlMount value={value} active={false} thumbnail>
          <ConnectEmblem value={value} dark={dark} phase="online" miniature/>
        </ControlMount>
      </span>
      <span><strong>主题与动效</strong><small>{scene.name} · {modes[mode]}</small></span>
      <ChevronRight size={18}/>
    </button>
    <ThemeMode theme={theme}/>
  </section>;
}

// Keep transient slider changes local. Do not write the browser preference
// on every pointer movement or re-render the live network dashboard.
function SurfaceEditor({theme}: {theme: Theme}) {
  const {value, dark, update} = theme;
  const [draft, preview] = useState<Appearance>();
  useLayoutEffect(() => {
    if (draft) applyAppearance(draft, dark);
  }, [draft, dark]);
  // Restore the committed surface on cancellation or dismissal. Do not
  // repaint the original palette between consecutive pointer samples.
  const editing = !!draft;
  useLayoutEffect(() => {
    if (editing) return () => applyAppearance(value, dark);
  }, [editing, value, dark]);
  return <details className="web-surfaces">
    <summary>玻璃与卡片<ChevronRight size={16} aria-hidden/></summary>
    <div className="bw-theme-details">
      <SurfaceControls value={draft ?? value} dark={dark} preview={preview}
        cancel={() => preview(undefined)}
        commit={next => { preview(undefined); update({details: next.details}); }}/>
    </div>
  </details>;
}

export function ThemeEditor({theme, close}: {theme: Theme; close: () => void}) {
  const {value, update, dark, systemReduced} = theme;
  const reduced = value.reducedMotion || systemReduced;
  return <Sheet close={close} className="web-theme">
    {dismiss => <>
      <div className="row">
        <h2 id="dialog-title">主题与动效</h2>
        <button className="bw-link" type="button" onClick={theme.reset}><RotateCcw size={15}/>恢复默认</button>
        <button className="icon" type="button" aria-label="关闭" onClick={dismiss}><X/></button>
      </div>
      <div className="bw-collection">
        <ThemeMode theme={theme}/>
        <PresetGallery current={value} dark={dark} phase="online" active={!reduced && value.ambient}
          choose={scene => update({ scene: scene.id, intensity: 100, ambient: true, details: undefined, accent: undefined },
            scene.mode === 'dark' ? 'dark' : 'light')}/>
        <IconStylePicker value={value.details?.iconStyle} skin={value.scene || DEFAULT_SCENE}
          choose={iconStyle => update({details: {...value.details, iconStyle}})}/>
        <SurfaceEditor theme={theme}/>
        <Switch title="场景动效" description="让连接卡片中的场景随连接状态变化。" checked={value.ambient} disabled={reduced}
          change={ambient => update({ambient})}/>
        <Switch title="减少动态效果" description={systemReduced ? '已跟随系统减少动态效果。' : '关闭滑动、图标和场景动画。'}
          checked={reduced} disabled={systemReduced} change={reducedMotion => update({reducedMotion})}/>
        <p>外观仅保存在当前浏览器中。</p>
      </div>
    </>}
  </Sheet>;
}
