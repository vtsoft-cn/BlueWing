import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Server, Waypoints } from 'lucide-react';
import { filterResources, type ResourceRow } from './resourceCatalog';

const pageSize = 8;

export function VpnResourceList({rows,dns,connected,softEther}:{
  rows:ResourceRow[]; dns?:string[]; connected:boolean; softEther:boolean;
}) {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const results = useMemo(()=>filterResources(rows,query),[rows,query]);
  // A gateway may put an entire directory of addresses in a single rule.
  const searchable = rows.length > pageSize || rows.reduce((n,row) =>
    n + row.target.domains.length + row.target.cidrs.length, 0) > pageSize;
  const pages = Math.ceil(results.length / pageSize);
  const page = Math.max(0, Math.min(offset, pages - 1));
  const start = page * pageSize;
  return <div id="vpn-resources-panel" role="tabpanel" aria-labelledby="vpn-resources-tab" className="vpn-resource-body">
    {!!dns?.length && <div className="vpn-dns-line">
      <Server size={14}/><span>VPN DNS</span><code>{dns.join(' / ')}</code>
      <span className="vpn-cache-label">{connected ? '当前下发' : '上次下发'}</span>
    </div>}
    {!rows.length ? <div className="vpn-resources-empty">
      <Waypoints size={21}/>
      <div>
        <h4>{softEther ? '还没有公司资源' : '连接后自动获取公司资源'}</h4>
        <p>可在上方输入公司网址或 IP，添加需要通过此接入访问的地址。</p>
      </div>
    </div> : <>
      {(searchable || query) && <div className="vpn-resource-tools">
        <label className="vpn-search">
          <Search size={15}/>
          <input value={query} aria-label="搜索接入资源" placeholder="搜索域名、IP、端口或来源"
            autoComplete="off" type="search" maxLength={4096} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
        </label>
        <small role="status">{results.length} 条</small>
        {pages > 1 && <div className="vpn-page-controls">
          <button type="button" className="vpn-icon-button" aria-label="上一页资源" disabled={!page}
            onClick={()=>setOffset(page-1)}><ChevronLeft size={15}/></button>
          <span>{page+1} / {pages}</span>
          <button type="button" className="vpn-icon-button" aria-label="下一页资源" disabled={page+1>=pages}
            onClick={()=>setOffset(page+1)}><ChevronRight size={15}/></button>
        </div>}
      </div>}
      {!results.length ? <p className="vpn-resource-none">没有匹配的资源
        <button type="button" className="vpn-text-button" onClick={()=>setQuery('')}>清空搜索</button>
      </p> : <div className="vpn-resource-table-wrap" key={page + '-' + query}>
        <table className="vpn-resource-table">
          <thead><tr><th>目标地址 / 端口</th><th>来源 / 协议</th></tr></thead>
          <tbody>
            {results.slice(start,start+pageSize).map(({target,source,match},i)=>{
              const values=[...target.domains,...target.cidrs];
              const title=(match ?? values[0]) + (values.length>1 ? ' 等 ' + values.length + ' 个地址' : '');
              return <tr key={i + ':' + title}>
                <td>{values.length>1 || title.length>34
                  ? <details><summary>{title}</summary><code>{values.join('\n')}</code></details>
                  : <span>{title}</span>}
                  <small>{target.ports?.join(', ') || '全部端口'}</small>
                </td>
                <td><span>{source}</span>
                  <small>{target.guardOnly?'仅保护，不转发':(target.network || (softEther ? 'TCP / UDP' : 'TCP')).toUpperCase()}</small>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
    </>}
  </div>;
}
