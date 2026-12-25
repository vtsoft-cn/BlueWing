import React, { memo, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { glassAreas, photoOptions, type GlassArea, type Transparency } from '../../utils/windowPhoto';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Segment } from '../components/Segment';
import { Slider } from './ThemeDetails';
import { paintTransparency, setPhoto, updatePhoto, useWindowPhoto } from './useWindowPhoto';
import { RailArt } from './RailArt';
import './backdrop.css';

// Only sample the user's own image. This tiny copy chooses the ink colour,
// never the image shown in the opening. The latter is the original <img>.
function usePhotoContrast(url: string, dark: boolean) {
  const image = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const img = image.current;
    const layout = img?.parentElement?.nextElementSibling as HTMLElement | null;
    const nav = layout?.querySelector<HTMLElement>('.bw-sidebar nav');
    const list = nav?.querySelector<HTMLElement>('.bw-nav-list');
    if (!img || !layout || !nav || !list) return;
    const sample = new OffscreenCanvas(128, 96);
    const context = sample.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-nav]'));
    let pixels: Uint8ClampedArray | undefined;
    let tint = 0, strength = 0;
    // Theme sliders change only the tint. Reuse the cropped sample; never
    // decode or rescale a photo as the user adjusts a colour or strength.
    const updateTint = () => {
      const style = document.documentElement.style;
      const hex = style.getPropertyValue('--bw-glass').trim();
      const next = parseFloat(style.getPropertyValue('--bw-glass-mix')) / 100 || 0;
      const colour = parseInt(hex.slice(1), 16);
      const level = .213 * (colour >> 16) + .715 * ((colour >> 8) & 255) + .072 * (colour & 255);
      if (level === tint && strength === next) return;
      tint = level;
      strength = next;
      contrast();
    };
    const contrast = () => {
      if (!pixels) return;
      const frame = img.getBoundingClientRect();
      const scaleX = sample.width / frame.width, scaleY = sample.height / frame.height;
      for (const button of buttons) {
        const rect = button.getBoundingClientRect();
        let light = 0, count = 0;
        // Sample the part occupied by the glyph and the label, not the
        // empty space at the far end of a wide menu item.
        const x0 = Math.round((rect.x + 14 - frame.x) * scaleX);
        const y0 = Math.round((rect.y + 7 - frame.y) * scaleY);
        const end = Math.round((rect.x + rect.width * .68 - frame.x) * scaleX);
        const bottom = Math.round((rect.bottom - 7 - frame.y) * scaleY);
        for (let y = Math.max(y0, 0); y < Math.min(bottom, sample.height); y++) {
          for (let x = x0; x < end; x++) {
            const i = (y * sample.width + x) * 4;
            light += .213 * pixels[i] + .715 * pixels[i+1] + .072 * pixels[i+2];
            count++;
          }
        }
        if (count) button.dataset.ink = light / count * (1 - strength) + tint * strength > 119 ? 'dark' : 'light';
      }
    };
    const measure = () => {
      if (!img.naturalWidth || !img.width || !img.height) return;
      const scale = Math.max(img.width / img.naturalWidth, img.height / img.naturalHeight);
      const width = img.width / scale, height = img.height / scale;
      context.fillStyle = dark ? '#10192b' : '#f4f7fb';
      context.fillRect(0, 0, sample.width, sample.height);
      context.drawImage(img, (img.naturalWidth - width) / 2, (img.naturalHeight - height) / 2,
        width, height, 0, 0, sample.width, sample.height);
      pixels = context.getImageData(0, 0, sample.width, sample.height).data;
      // The main text area may need contrast against a bright sky or dark
      // landscape. Its guard is outside the rail, which always sees the photo.
      let conflict = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const level = (.213 * pixels[i] + .715 * pixels[i+1] + .072 * pixels[i+2]) / 255;
        conflict += Math.max(0, (dark ? level : 1 - level) - .38);
      }
      const guard = Math.min(.46, conflict * 6 / pixels.length);
      layout.style.setProperty('--photo-guard', Math.round(100 * guard) + '%');
      contrast();
    };
    const palette = new MutationObserver(updateTint);
    palette.observe(document.documentElement, {attributes:true, attributeFilter:['style']});
    updateTint();
    const observer = new ResizeObserver(measure);
    observer.observe(img);
    observer.observe(list);
    img.addEventListener('load', measure);
    nav.addEventListener('scroll', contrast, { passive: true });
    if (img.complete) measure();
    return () => {
      observer.disconnect();
      palette.disconnect();
      img.removeEventListener('load', measure);
      nav.removeEventListener('scroll', contrast);
      layout.style.removeProperty('--photo-guard');
      for (const button of buttons) delete button.dataset.ink;
    };
  }, [url, dark]);
  return image;
}

export const WindowBackdrop = memo(function WindowBackdrop({ scene, dark }: { scene: string; dark: boolean }) {
  const { url, options, active, hideArt } = useWindowPhoto();
  const image = usePhotoContrast(active ? url : '', dark);
  useLayoutEffect(() => {
    if (active) paintTransparency(options.glass);
  }, [active, options.glass]);
  return <div className="bw-wallpaper" aria-hidden="true" data-wall={active ? 'photo' : scene}
    data-hide-art={hideArt || undefined}>
    {active ? <img ref={image} src={url} draggable={false} alt=""/> : <RailArt scene={scene}/>}
  </div>;
});

export function IllustrationSwitch() {
  const { options, busy } = useWindowPhoto();
  return <button type="button" className="bw-option" role="switch" disabled={busy}
    aria-label="显示主题插画" aria-checked={options.illustrated}
    onClick={() => updatePhoto({ illustrated: !options.illustrated })}>
    <span><strong>显示主题插画</strong><small>仅影响首页连接区</small></span>
    <span className="bw-switch"/>
  </button>;
}

export function BackgroundPicker({ onAdjust }: { onAdjust: () => void }) {
  const { url, busy, active } = useWindowPhoto();
  const input = useRef<HTMLInputElement>(null);
  return <div className="bw-option bw-pick-wall">
    <div className="bw-photo-source">
      {url && <img src={url} alt="" draggable={false}/>}
      <span><strong>窗口背景</strong><small>{active ? '使用本机图片' : '跟随主题'}</small></span>
      <button type="button" className="bw-button" disabled={busy} onClick={() => input.current?.click()}>
        <ImagePlus size={15}/>{busy ? '处理中…' : url ? '更换图片' : '选择图片'}
      </button>
      {url && <button type="button" className="bw-link" title="移除本机图片" aria-label="移除本机图片"
        disabled={busy} onClick={() => void setPhoto(null)}><Trash2 size={15}/></button>}
      <input type="file" ref={input} hidden accept="image/jpeg,image/png,image/webp" aria-label="本机背景图片"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void setPhoto(file);
        }}/>
    </div>
    {url && <button type="button" className="bw-photo-switch" role="switch"
      aria-checked={active} disabled={busy} onClick={() => updatePhoto({ enabled: !active })}>
      <strong>用图片覆盖主题背景</strong><span className="bw-switch"/>
    </button>}
    {active && <button type="button" className="bw-button bw-photo-open" disabled={busy} onClick={onAdjust}>
      <SlidersHorizontal size={15}/>调整区域透明度
    </button>}
  </div>;
}

export type PreviewPage = 'dashboard' | 'appearance';

export function PhotoEditor({ page, onPreview, onClose, hasArt }: {
  page: PreviewPage; onPreview: (page: PreviewPage) => void; onClose: () => void; hasArt: boolean;
}) {
  const { options } = useWindowPhoto();
  const [left, setLeft] = useState(false);
  const [draft, setDraft] = useState<Transparency | null>(null);
  const glass = draft ?? options.glass;
  useLayoutEffect(() => { paintTransparency(glass); }, [glass]);
  useLayoutEffect(() => () => paintTransparency(options.glass), [options.glass]);

  const commit = (next: Transparency) => {
    setDraft(null);
    updatePhoto({ glass: next });
  };
  function control([id, label]: readonly [GlassArea, string, number]) {
    const isCard = id === 'cards';
    const homeArea = !isCard && !['rail', 'header', 'page'].includes(id);
    return <div key={id} onFocus={() => {
      if (isCard) onPreview('appearance');
      else if (homeArea) onPreview('dashboard');
    }}>
      <Slider label={label} value={glass[id]}
        preview={n => setDraft({ ...options.glass, [id]: n })}
        commit={n => commit({ ...options.glass, [id]: n })} cancel={() => setDraft(null)}/>
    </div>;
  }

  return <ModalShell onClose={onClose} overlayClassName={'bw-photo-overlay' + (left ? ' is-left' : '')}>
    <section role="dialog" aria-modal="true" aria-label="区域透明度" className="bw-card bw-photo-editor">
      <header>
        <h3>区域透明度</h3>
        <button type="button" className="bw-link" onClick={() => setLeft(!left)}>
          {left ? <ArrowRight size={14}/> : <ArrowLeft size={14}/>}{left ? '移到右侧' : '移到左侧'}
        </button>
        <ModalCloseX autoFocus label="返回主题设置"/>
      </header>
      <div className="bw-photo-pages">
        <span>预览</span>
        <Segment value={page} aria-label="预览页面">
          <button type="button" aria-pressed={page === 'dashboard'} onClick={() => onPreview('dashboard')}>首页</button>
          <button type="button" aria-pressed={page === 'appearance'} onClick={() => onPreview('appearance')}>设置</button>
        </Segment>
      </div>
      <div className="bw-photo-ranges">
        <h4>窗口</h4>
        {glassAreas.slice(0, 4).map(control)}
        <h4>首页仪表盘</h4>
        {hasArt && <IllustrationSwitch/>}
        {glassAreas.slice(4).map(control)}
      </div>
      <footer>
        <span>数值越高，底图越明显</span>
        <button type="button" className="bw-link" onClick={() => commit(photoOptions().glass)}>
          <RotateCcw size={13}/>重置透明度
        </button>
      </footer>
    </section>
  </ModalShell>;
}
