import React, { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, GripVertical } from 'lucide-react';
import { moveRowInView, reduceMotion, returnRow, takeRowMotion } from '../hooks/motion';
import { onDragInterrupt } from '../hooks/pointerDrag';

// Keep the DOM and the selected login stable until release. The list can
// scroll underneath the pointer, so offsets are always in list coordinates.
function startGrip(event: React.PointerEvent<HTMLButtonElement>, from: number,
  move: (to:number)=>void, pickedUp: ()=>void) {
  const grip = event.currentTarget;
  const list = grip.closest<HTMLElement>('.vpn-profile-items')!;
  const rows = Array.from(list.children) as HTMLElement[];
  const source = rows[from];
  const pointer = event.pointerId;
  const initialY = event.clientY;
  const initialScroll = list.scrollTop;
  const events = new AbortController();
  const options = { signal:events.signal, capture:true };
  let y = initialY, frame = 0, to = from, dragging = false, offset = 0;
  let previousFrame = 0, remainder = 0;
  const draw = () => {
    cancelAnimationFrame(frame);
    const rect = list.getBoundingClientRect();
    const edge = Math.min(38, rect.height/5);
    const velocity = Math.min(14, Math.max(-14,
      (Math.min(0,y-rect.top-edge) + Math.max(0,y-rect.bottom+edge)) * .38));
    // Pointer events and refresh rates vary widely. Integrate the edge
    // speed over elapsed time rather than moving once per mouse event.
    const now = performance.now();
    const frames = previousFrame ? Math.min(2, (now - previousFrame) * .06) : 1;
    previousFrame = now;
    const before = list.scrollTop;
    const limit = list.scrollHeight - list.clientHeight;
    if (velocity && (velocity > 0 ? before < limit : before > 0)) {
      const distance = velocity * frames + remainder;
      list.scrollTop = before + Math.round(distance);
      remainder = distance - (list.scrollTop - before);
      frame = requestAnimationFrame(draw);
    } else {
      remainder = 0;
    }
    const shift = Math.max(rows[0].offsetTop-source.offsetTop,
      Math.min(rows[rows.length-1].offsetTop+rows[rows.length-1].offsetHeight-source.offsetHeight-source.offsetTop,
        offset + y - initialY + list.scrollTop - initialScroll));
    const center = source.offsetTop + source.offsetHeight/2 + shift;
    const distance = (row: HTMLElement) => Math.abs(center - row.offsetTop - row.offsetHeight/2);
    const target = rows.reduce((best,row,i)=>distance(row) < distance(rows[best]) ? i : best, from);
    if (target!==to) {
      to = target;
      const gap = rows[1].offsetTop - rows[0].offsetTop - rows[0].offsetHeight;
      rows.forEach((row,i)=>{
        if (i===from) return;
        const space = i>=to && i<from ? 1 : i>from && i<=to ? -1 : 0;
        row.style.setProperty('--move-y', space * (source.offsetHeight+gap) + 'px');
      });
    }
    source.style.setProperty('--move-y', shift+'px');
  };
  const finish = (commit: boolean) => {
    if (events.signal.aborted) return;
    events.abort();
    cancelAnimationFrame(frame);
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    if (!dragging) return;
    const changed = commit && to!==from && list.isConnected;
    // useListMotion reads the preview transforms during this layout commit.
    // Removing them earlier would replay the entire movement at drop time.
    if (changed) flushSync(()=>move(to));
    for (const row of rows) {
      if (!changed && row.isConnected && !reduceMotion()) returnRow(row);
      delete row.dataset.preview;
      row.style.removeProperty('--move-y');
    }
    delete source.dataset.lifted;
    delete list.dataset.reordering;
  };
  const cancel = () => finish(false);
  window.addEventListener('pointermove', e=>{
    if (e.pointerId!==pointer) return;
    y = e.clientY;
    if (!dragging) {
      if (Math.abs(y-initialY)<5 || !e.buttons) return;
      try { grip.setPointerCapture(pointer); } catch { cancel(); return; }
      pickedUp();
      dragging = true;
      const offsets = rows.map(takeRowMotion);
      offset = offsets[from];
      list.dataset.reordering='';
      source.dataset.lifted='';
      rows.forEach((row,i) => {
        row.dataset.preview='';
        if (offsets[i]) row.style.setProperty('--move-y',offsets[i]+'px');
      });
      // Force the first preview to account for any interrupted moves, even
      // when the pointer is still inside its original slot.
      to = -1;
    }
    draw();
  },options);
  window.addEventListener('pointerup',e=>{
    if (e.pointerId!==pointer) return;
    if (dragging) { y=e.clientY; draw(); }
    finish(true);
  }, options);
  window.addEventListener('lostpointercapture',e=>{if(e.target===grip && e.pointerId===pointer)cancel();},options);
  window.addEventListener('pointercancel',e=>{if(e.pointerId===pointer)cancel();},options);
  window.addEventListener('pointerdown',cancel,options);
  window.addEventListener('keydown',e=>{
    if (e.key==='Escape' && dragging) { e.preventDefault();e.stopPropagation();cancel(); }
  },options);
  onDragInterrupt(events.signal,cancel);
  return cancel;
}

export function ProfileGrip({name, index, count, revision, move}: {
  name:string; index:number; count:number; revision:string; move:(to:number)=>void;
}) {
  const menuId=React.useId();
  const [expanded, setExpanded]=React.useState(false);
  const popup=useRef<HTMLDivElement>(null);
  const button=useRef<HTMLButtonElement>(null);
  const dragged=useRef(false);
  const wasOpen=useRef(false);
  const cancel=useRef<(()=>void)|undefined>(undefined);
  useLayoutEffect(()=>{
    const panel = popup.current;
    return () => {
      cancel.current?.();
      if (panel?.matches(':popover-open')) panel.hidePopover();
    };
  },[revision]);
  useLayoutEffect(()=>{
    if (!expanded) return;
    const panel = popup.current!;
    const close = () => { if (panel.matches(':popover-open')) panel.hidePopover(); };
    // A fixed menu must never appear to belong to the next company as
    // the list scrolls underneath it. Only the open menu listens.
    window.addEventListener('scroll',close,true);
    window.addEventListener('resize',close);
    return () => {
      window.removeEventListener('scroll',close,true);
      window.removeEventListener('resize',close);
    };
  },[expanded]);
  function shift(to:number) {
    popup.current?.hidePopover();
    const row = button.current?.closest<HTMLElement>('.vpn-profile-item');
    const target = row?.parentElement?.children[to];
    if (row && target instanceof HTMLElement && to !== index) {
      moveRowInView(row, target, () => flushSync(() => move(to)));
    }
    button.current?.focus({preventScroll:true});
  }
  return <>
    <button type="button" ref={button} className="vpn-order-grip" title="拖动或点按排序，仅调整显示顺序"
      aria-haspopup="menu" aria-controls={menuId} aria-expanded={expanded} aria-label={'调整显示顺序 ' + name} aria-keyshortcuts="ArrowUp ArrowDown Home End"
      onPointerDown={e=>{
        if (!e.isPrimary || e.button!==0) return;
        e.stopPropagation();
        cancel.current?.();
        wasOpen.current = !!popup.current?.matches(':popover-open');
        dragged.current = false;
        cancel.current=startGrip(e,index,move,()=>{dragged.current=true;popup.current?.hidePopover();});
      }}
      onKeyDown={e=>{
        const dest = {ArrowUp:index-1,ArrowDown:index+1,Home:0,End:count-1}[e.key];
        if (dest===undefined) return;
        e.preventDefault(); e.stopPropagation(); shift(dest);
      }}
      onClick={e=>{
        e.stopPropagation();
        if (e.detail && (dragged.current || wasOpen.current)) {
          if (popup.current?.matches(':popover-open')) popup.current.hidePopover();
          return;
        }
        const panel=popup.current!;
        if (panel.matches(':popover-open')) {panel.hidePopover();return;}
        const rect=e.currentTarget.getBoundingClientRect();
        panel.showPopover();
        const up = rect.bottom+panel.offsetHeight+10 > innerHeight && rect.top >= panel.offsetHeight+10;
        panel.dataset.up = String(up);
        panel.style.top = (up ? rect.top-panel.offsetHeight-4 : Math.max(6,Math.min(rect.bottom+4,innerHeight-panel.offsetHeight-6)))+'px';
        panel.style.left=Math.max(6,Math.min(rect.left,innerWidth-panel.offsetWidth-6))+'px';
        panel.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true});
      }}><GripVertical size={16}/></button>
    <div id={menuId} popover="auto" className="vpn-order-options" ref={popup} role="menu" aria-label="调整接入显示顺序"
      onToggle={e => setExpanded(e.currentTarget.matches(':popover-open'))}
      onKeyDown={e=>{
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.currentTarget.hidePopover();
          button.current?.focus({preventScroll:true});
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
          return;
        }
        const choices = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
        const at = choices.indexOf(document.activeElement as HTMLButtonElement);
        const index = {ArrowUp:at-1, ArrowDown:at+1, Home:0, End:choices.length-1}[e.key];
        if (index === undefined) return;
        e.preventDefault(); e.stopPropagation();
        choices[(index+choices.length)%choices.length]?.focus({preventScroll:true});
      }}
      onClick={e=>e.stopPropagation()}>
      <small>仅调整显示顺序</small>
      <button type="button" disabled={!index} role="menuitem" tabIndex={-1} onClick={()=>shift(0)}><ArrowUpToLine size={14}/>置顶</button>
      <button type="button" disabled={!index} role="menuitem" tabIndex={-1} onClick={()=>shift(index-1)}><ArrowUp size={14}/>上移</button>
      <button type="button" disabled={index===count-1} role="menuitem" tabIndex={-1} onClick={()=>shift(index+1)}><ArrowDown size={14}/>下移</button>
      <button type="button" disabled={index===count-1} role="menuitem" tabIndex={-1} onClick={()=>shift(count-1)}><ArrowDownToLine size={14}/>置底</button>
    </div>
  </>;
}
