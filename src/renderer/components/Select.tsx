import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { reduceMotion } from '../hooks/motion';

// A base-select's default face is an anonymous flex item. Give the value its
// own shrinkable box so long names cannot push the arrow out of the field.
// The browser still handles selection, type-ahead and form submission.
const customFace = typeof window !== 'undefined' && 'HTMLSelectedContentElement' in window &&
  CSS.supports('appearance', 'base-select');

export function NativeSelect({ children, className = '', onKeyDown, ...props }:
  Omit<React.ComponentPropsWithoutRef<'select'>, 'multiple' | 'size'>) {
  return <select {...props} className={customFace ? 'bw-native-select ' + className : className} onKeyDown={e => {
    // Escape should dismiss the picker first, even inside a modal editor.
    if (customFace && e.key === 'Escape' && e.currentTarget.matches(':open')) e.stopPropagation();
    onKeyDown?.(e);
  }}>
    {customFace && <button type="button" tabIndex={-1}>
      {React.createElement('selectedcontent')}<ChevronDown size={15}/>
    </button>}
    {children}
  </select>;
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  prefix?: React.ReactNode;
}

type Position = {left:number; width:number; maxHeight:number; top?:number; bottom?:number};

export function Select({ value, options, onChange, className = '', placeholder, ariaLabel, prefix }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position>();
  const [cursor, setCursor] = useState(-1);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const index = options.findIndex(o => o.value === value);
  const current = options[index];
  const expand = () => {
    setCursor(index >= 0 && !current.disabled ? index : options.findIndex(o=>!o.disabled));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const choose = (i: number) => {
    if (!open || !options[i] || options[i].disabled) return;
    close();
    button.current?.focus({preventScroll:true});
    if (options[i].value !== value) onChange(options[i].value);
  };
  useLayoutEffect(() => {
    if (!open) {
      if (!position) return;
      if (reduceMotion()) { setPosition(undefined); return; }
      const timer = window.setTimeout(()=>setPosition(undefined), 125);
      return () => window.clearTimeout(timer);
    }
    const place = () => {
      if (!button.current) return;
      const r = button.current.getBoundingClientRect();
      // A full-width field should not open a narrower menu. Leave an inset
      // at the viewport edge when a compact field needs a wider list.
      const width = Math.min(Math.max(180, r.width), window.innerWidth - 20);
      const alignRight = r.left + width > window.innerWidth - 12;
      const left = Math.max(10, Math.min(window.innerWidth - width - 10, alignRight ? r.right - width : r.left));
      const below = window.innerHeight - r.bottom - 14;
      const above = r.top - 14;
      const up = below < Math.min(248,options.length * 36 + 10) && above > below;
      setPosition({ left, width, maxHeight: Math.max(42,Math.min(248,up?above:below)),
        ...(up ? {bottom:window.innerHeight - r.top + 5} : {top:r.bottom + 5}) });
    };
    place();
    const outside = (e: Event) => {
      if (e.target instanceof Node && !button.current?.contains(e.target) && !panel.current?.contains(e.target)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation(); close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize',place);
    window.addEventListener('blur',close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize',place);
      window.removeEventListener('blur',close);
    };
  }, [open,options.length]);

  useLayoutEffect(() => {
    const container = panel.current;
    const option = container?.children[cursor] as HTMLElement | undefined;
    if (!open || !container) return;
    if (!option) { container.removeAttribute('data-placed'); return; }
    const {offsetTop:top, offsetHeight:height} = option;
    const {scrollTop,clientHeight} = container;
    container.style.setProperty('--item-y', top + 'px');
    container.style.setProperty('--item-height', height + 'px');
    container.toggleAttribute('data-placed', true);
    if (top < scrollTop) container.scrollTop = top - 4;
    else if (top + height > scrollTop + clientHeight) {
      container.scrollTop = top + height - clientHeight + 4;
    }
  },[open,position,cursor]);

  const handleKey = (e:React.KeyboardEvent) => {
    if (e.key === 'Tab') { close(); return; }
    if (!['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (!open) { expand(); return; }
    if (e.key === 'Enter' || e.key === ' ') { choose(cursor); return; }
    const step = e.key === 'ArrowUp' || e.key === 'End' ? -1 : 1;
    let i = e.key === 'Home' ? -1 : e.key === 'End' ? options.length : cursor;
    for (let n = 0; n < options.length; n++) {
      i = (i + step + options.length) % options.length;
      if (!options[i].disabled) { setCursor(i); break; }
    }
  };

  return <>
    <button ref={button} type="button" role="combobox" aria-label={ariaLabel}
      aria-controls={open ? id : undefined} aria-haspopup="listbox" aria-expanded={open}
      aria-activedescendant={open && cursor>=0 ? id+'-'+cursor : undefined}
      onKeyDown={handleKey} onClick={() => open ? close() : expand()}
      className={'bw-select ' + className}>
      {prefix}<span>{current?.label || placeholder || value}</span><ChevronDown size={15}/>
    </button>
    {position && createPortal(
      <div id={id} ref={panel} role="listbox" aria-label={ariaLabel} aria-hidden={!open}
        style={position} className="bw-select-list no-drag" data-open={open} data-up={!!position.bottom}
        onMouseDown={e=>e.preventDefault()}>
        {options.map((o,i) => <button key={o.value + i} role="option" type="button" tabIndex={-1}
          id={id+'-'+i} disabled={o.disabled || !open} aria-selected={o.value === value}
          data-focus={cursor===i} onPointerMove={()=>{if (open && !o.disabled) setCursor(i);}}
          onClick={()=>choose(i)}>
          <span>{o.label}</span>{o.value === value && <Check size={15}/>}
        </button>)}
        {!options.length && <span>暂无可选项</span>}
      </div>, document.body)}
  </>;
}
