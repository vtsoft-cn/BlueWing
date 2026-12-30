import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ProxyNode } from '../../types';
import { revealItem } from '../hooks/motion';
import { NativeSelect } from '../components/Select';

// Bound the expensive card tree. Searching, ordering and latency tests all
// operate on the full result set in Nodes, before this slice is taken.
const pageSize = 96;

export function useNodeWindow(nodes: ProxyNode[], filterKey: string) {
  const [cursor, setCursor] = useState({filterKey, page:0});
  const [target, locate] = useState('');
  const anchor = useRef<HTMLDivElement>(null);
  const pages = Math.ceil(nodes.length / pageSize);
  const page = filterKey === cursor.filterKey ? Math.max(0,Math.min(cursor.page, pages-1)) : 0;
  useLayoutEffect(() => {
    if (filterKey !== cursor.filterKey || page !== cursor.page) setCursor({filterKey,page});
    if (!target) return;
    const found = nodes.findIndex(n => n.id === target);
    if (found >= 0) {
      const next = Math.floor(found / pageSize);
      if (next !== page) {
        setCursor({filterKey,page:next});
        return;
      }
      const name = anchor.current?.querySelectorAll<HTMLButtonElement>('.bw-node-card h4 button')[found % pageSize];
      if (name) {
        name.focus({preventScroll:true});
        revealItem(name.closest<HTMLElement>('.bw-node-card') || name);
      }
    }
    locate('');
  }, [cursor, filterKey, nodes, page, target]);

  const go = (next: number) => {
    setCursor({filterKey,page:next});
    const header=anchor.current?.querySelector<HTMLElement>('.bw-node-pager');
    if (header) revealItem(header);
  };
  const start = page * pageSize;
  const end = Math.min(nodes.length,start + pageSize);
  const controls = pages > 1 && <nav className="bw-node-pager" aria-label="节点分页">
    <span>{start+1} – {end} / {nodes.length}</span>
    <button className="bw-link" disabled={!page} onClick={()=>go(page-1)} aria-label="上一页"><ChevronLeft size={16}/></button>
    <NativeSelect aria-label="跳至第几页" value={page} onChange={e=>go(Number(e.target.value))}>
      {Array.from({length:pages}, (_,i)=><option key={i} value={i}>第 {i+1} 页</option>)}
    </NativeSelect>
    <button className="bw-link" disabled={page+1===pages} onClick={()=>go(page+1)} aria-label="下一页"><ChevronRight size={16}/></button>
  </nav>;
  return {anchor, locate, start, end, controls};
}
