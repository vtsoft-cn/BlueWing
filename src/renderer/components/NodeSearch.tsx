import { useRef, type InputHTMLAttributes } from 'react';
import { Search, Star, X } from 'lucide-react';
import './node-search.css';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  query: string;
  onQuery: (value: string) => void;
  favorites: number;
  onlyFavorites: boolean;
  onFavorites: (value: boolean) => void;
};

export function NodeSearch({
  query, onQuery, favorites, onlyFavorites, onFavorites, onKeyDown, ...input
}: Props) {
  const field = useRef<HTMLInputElement>(null);
  function clear() {
    onQuery('');
    field.current?.focus({ preventScroll: true });
  }
  return <div className="bw-node-search">
    <label>
      <Search size={15} aria-hidden="true"/>
      <input ref={field} type="text" autoComplete="off" spellCheck={false}
        aria-label="搜索节点" placeholder="搜索名称、地址或协议" {...input} value={query}
        onChange={e => onQuery(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' && query) {
            e.preventDefault();
            e.stopPropagation();
            clear();
          } else onKeyDown?.(e);
        }}/>
    </label>
    {query && <button type="button" className="bw-clear-search" aria-label="清空节点搜索" onClick={clear}>
      <X size={14}/>
    </button>}
    <button type="button" aria-pressed={onlyFavorites} className="bw-only-stars" aria-label="只看收藏"
      title={onlyFavorites ? '显示所有节点' : '只看收藏 · ' + favorites}
      onClick={() => { onFavorites(!onlyFavorites); field.current?.focus({ preventScroll: true }); }}>
      <Star size={15} aria-hidden="true"/><span>{favorites}</span>
    </button>
  </div>;
}

export function EmptySearch({ reset, noFavorites }: {reset: () => void; noFavorites: boolean}) {
  return <div className="bw-node-empty">
    {noFavorites ? <Star size={21}/> : <Search size={21}/>}
    <div role="status">
      <strong>{noFavorites ? '还没有收藏节点' : '没有匹配的节点'}</strong>
      <small>{noFavorites ? '在节点卡片上点星标，就能在这里快速找到它。' : '可以换一个关键词，或清除当前筛选。'}</small>
    </div>
    <button type="button" className="bw-button" onClick={reset}>查看全部</button>
  </div>;
}
