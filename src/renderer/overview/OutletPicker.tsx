import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, History, LocateFixed, Server, ShieldCheck, Star } from 'lucide-react';
import type { ProxyNode } from '../../types';
import { indexNodes, type NodeGroup } from '../../utils/nodeSearch';
import { quickLatency } from '../../utils/nodeSpeed';
import { EmptySearch, NodeSearch } from '../components/NodeSearch';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import './outlet-picker.css';

interface Props {
  nodes: ProxyNode[];
  groups: NodeGroup[];
  current?: string;
  recent: string[];
  source?: 'title' | 'home' | 'shortcut';
  busy: boolean;
  choose: (node?: ProxyNode) => void;
  close: () => void;
  footer: (dismiss: () => void) => ReactNode;
}

// Match the fixed two-line option height. Only a window of rows needs SVGs,
// even when a subscription supplies several thousand nodes.
const rowHeight = 64;
const buffer = 5;
const pageSize = 6;
const directId = 'direct';
const keyOf = (node?: ProxyNode) => node ? 'node-' + node.id : directId;

type Scope = 'all' | 'favorites' | 'recent';

export function OutletPicker({ nodes, groups, current, recent, source, busy, choose, close, footer }: Props) {
  const [query, search] = useState('');
  const [scope, narrow] = useState<Scope>('all');
  const favorites = scope === 'favorites';
  const startInSearch = nodes.length > 5 || (source === 'shortcut' && nodes.length > 0);
  const [first, setFirst] = useState(0);
  const [cursor, aim] = useState<{ key: string; keyboard: boolean; slide: boolean }>();
  const list = useRef<HTMLDivElement>(null);
  const locating = useRef(false);
  const id = useId();
  const index = useMemo(() => indexNodes(nodes, groups), [nodes, groups]);
  const recentNodes = useMemo(() => recent.map(id => nodes.find(node => node.id === id))
    .filter((node): node is ProxyNode => !!node), [nodes, recent]);
  const options = useMemo(() => {
    const source = scope === 'recent' ? recentNodes : nodes;
    const rows: (ProxyNode | undefined)[] = source.filter(index.match(query, favorites));
    const term = query.trim().toLowerCase();
    if (scope === 'all' && ('本机直连'.includes(term) || term === 'direct')) rows.unshift(undefined);
    return rows;
  }, [index, nodes, query, favorites, scope, recentNodes]);

  const selected = options.findIndex(n => n?.id === current);
  const active = cursor ? options.findIndex(n => keyOf(n) === cursor.key) : -1;
  const start = Math.max(0, Math.min(first, options.length - pageSize) - buffer);
  const visible = options.slice(start, start + pageSize + buffer * 2);

  function scrollTo(top: number) {
    if (!list.current) return;
    list.current.scrollTop = top;
    setFirst(Math.floor(list.current.scrollTop / rowHeight));
  }
  function reveal(i: number) {
    const el = list.current;
    if (!el || i < 0) return;
    const top = i * rowHeight;
    if (top < el.scrollTop) scrollTo(top);
    else if (top + rowHeight > el.scrollTop + el.clientHeight) scrollTo(top + rowHeight - el.clientHeight);
  }
  // Never jump back to the current node on a live measurement or a mouse move.
  useLayoutEffect(() => {
    if (selected >= 0) reveal(selected);
  }, []);
  useLayoutEffect(() => {
    if (list.current) setFirst(Math.floor(list.current.scrollTop / rowHeight));
    if (locating.current) {
      locating.current = false;
      if (selected >= 0) locate();
    }
  }, [options]);
  function filter(text: string, next: Scope) {
    aim(undefined);
    scrollTo(0);
    search(text);
    narrow(next);
  }

  function point(i: number, keyboard: boolean) {
    aim({key: keyOf(options[i]), keyboard, slide: active >= 0 && Math.abs(i - active) < pageSize});
  }
  function locate() {
    if (selected < 0) {
      locating.current = true;
      filter('', 'all');
      return;
    }
    list.current?.focus({preventScroll: true});
    point(selected, true);
    // The list can still be expanding from a single matching row.
    // Anchor the target at the top instead of using that transient height.
    scrollTo(selected <= 1 ? 0 : selected * rowHeight);
  }
  function move(i: number) {
    const position = Math.max(0, Math.min(options.length - 1, i));
    point(position, true);
    reveal(position);
  }
  function inView(i: number) {
    const el = list.current;
    return !!el && i >= 0 && i * rowHeight >= el.scrollTop - 1 &&
      (i+1) * rowHeight <= el.scrollTop + el.clientHeight + 1;
  }
  function accept(i: number, dismiss: () => void) {
    if (busy || i < 0 || i >= options.length) return;
    if (i !== selected) choose(options[i]);
    dismiss();
  }
  function navigate(e: KeyboardEvent, dismiss: () => void) {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || !options.length) return;
    const field = e.target instanceof HTMLInputElement;
    const hasCursor = cursor?.keyboard && inView(active);
    const from = hasCursor ? active : !query.trim() && scope === 'all' && inView(selected) ? selected : first - 1;
    switch (e.key) {
      case 'ArrowDown': move(from + 1); break;
      case 'ArrowUp': move(from < 0 ? options.length - 1 : from - 1); break;
      case 'PageDown': move(from + pageSize); break;
      case 'PageUp': move(from - pageSize); break;
      case 'Home': if (field) return; move(0); break;
      case 'End': if (field) return; move(options.length - 1); break;
      case ' ':
        if (field) return;
        if (hasCursor) accept(active, dismiss); else move(first);
        break;
      case 'Enter':
        if (hasCursor) accept(active, dismiss);
        else if (query.trim() && options.length === 1) accept(0, dismiss);
        else move(Math.max(first, from));
        break;
      default: return;
    }
    e.preventDefault();
  }

  const descendant = active >= start && active < start + visible.length && cursor?.keyboard ? id+'-'+active : undefined;
  return <Portal>
    <ModalShell overlayClassName="bg-black/50" onClose={close}>{dismiss =>
      <div role="dialog" aria-modal="true" aria-label="选择网络出口" className="bw-card bw-outlets" data-from={source}
        style={{ '--full-height': Math.min(pageSize, nodes.length+1) * rowHeight + 'px' } as React.CSSProperties}
        onKeyDown={e => {
          if (e.key !== 'Tab') return;
          const items = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled:not([tabindex="-1"]), input, [tabindex="0"]');
          const first = items[0], last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }}>
        <div className="bw-line">
          <h3>选择网络出口 <small role="status">{options.length} 项</small></h3>
          {(scope === 'recent' || recentNodes.some(node => node.id !== current)) &&
            <button type="button" className="bw-link bw-recent-outlets" aria-pressed={scope === 'recent'}
              title="本次打开应用后用过的节点，最多显示 5 个"
              onClick={() => {
                filter(query, scope === 'recent' ? 'all' : 'recent');
                list.current?.closest('.bw-outlets')?.querySelector('input')?.focus({preventScroll: true});
              }}><History size={14}/>最近使用</button>}
          {nodes.length > pageSize && <button className="bw-link" type="button"
            disabled={selected < 0 && !query && scope === 'all'} onClick={locate}>
            <LocateFixed size={14}/>定位当前
          </button>}
          <ModalCloseX autoFocus={!startInSearch}/>
        </div>
        {nodes.length > 0 && <NodeSearch query={query} onQuery={text => filter(text, scope)}
          placeholder={scope === 'recent' ? '搜索最近用过的节点' : '搜索节点、地区、协议或订阅'} autoFocus={startInSearch}
          role="combobox" aria-controls={id} aria-autocomplete="list" aria-expanded={!!options.length}
          aria-activedescendant={descendant} onKeyDown={e => navigate(e, dismiss)}
          favorites={index.favorites} onlyFavorites={favorites} onFavorites={value => filter(query, value ? 'favorites' : 'all')}/>}
        <div className="bw-outlet-window"
          style={{ height: options.length ? Math.min(pageSize, options.length) * rowHeight : 88 }}>
        <div id={id} ref={list} role="listbox" aria-label="可用出口" aria-activedescendant={descendant}
          className="bw-outlet-list" tabIndex={options.length ? 0 : -1} hidden={!options.length}
          onFocus={e => { if (e.target === e.currentTarget && !cursor?.keyboard && options.length)
            move(selected >= first && selected < first + pageSize ? selected : first); }}
          onKeyDown={e => navigate(e, dismiss)}
          onScroll={e => {
            setFirst(Math.floor(e.currentTarget.scrollTop / rowHeight));
            if (cursor && (!cursor.keyboard || !inView(active))) aim(undefined);
          }}
          onMouseLeave={() => { if (!cursor?.keyboard) aim(undefined); }}>
          <div className="bw-outlet-track" role="presentation" data-aim={active >= 0 || undefined} data-slide={cursor?.slide || undefined}
            style={{ height: options.length * rowHeight, '--row': active * rowHeight + 'px' } as React.CSSProperties}>
            {visible.map((node, offset) => {
              const i = offset + start;
              const chosen = i === selected;
              const latency = node && quickLatency(node);
              const address = node && index.address(node);
              return <button key={keyOf(node)} type="button" tabIndex={-1} role="option" aria-selected={chosen}
                id={id+'-'+i} aria-posinset={i+1} aria-setsize={options.length} disabled={busy}
                style={{ top: i * rowHeight }} data-pointed={i === active || undefined}
                onPointerMove={() => { if (active !== i || cursor?.keyboard) point(i, false); }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => accept(i, dismiss)}>
                <span className="bw-tool-tile">{node ? <Server size={18}/> : <ShieldCheck size={18}/>}</span>
                <span><strong title={node?.name}>{node?.name ?? '本机直连'}</strong>
                  <small title={address}>{node ? node.type.toUpperCase()+' · '+address : '公司资源仍按企业 VPN 规则访问'}</small></span>
                {node?.starred && <Star size={13} fill="currentColor" aria-label="已收藏"/>}
                {!!latency && latency > 0 && <small>{latency} ms</small>}
                {chosen && <Check size={18}/>}
              </button>;
            })}
          </div>
        </div>
        {!options.length && <EmptySearch noFavorites={favorites && !index.favorites} reset={() => {
          filter('', 'all');
          list.current?.closest('.bw-outlets')?.querySelector('input')?.focus();
        }}/>}
        </div>
        {footer(dismiss)}
      </div>}
    </ModalShell>
  </Portal>;
}
