import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, CircleAlert, Globe2, LoaderCircle, Square, Timer, X } from 'lucide-react';
import { targets } from '../../utils/website';
import { finding } from '../../utils/websiteResult';
import { Sheet } from '../components/Sheet';
import { WebsitePaths } from './WebsitePaths';
import type { useWebsiteTest } from './useWebsiteTest';

type Props = {
  test: ReturnType<typeof useWebsiteTest>;
  node?: string;
  server?: boolean;
  more: () => void;
};

// Both views observe the same job. Opening or dismissing this sheet never
// starts a request, interrupts a test or changes the user's active route.
export function QuickWebsiteTest({ test, node, server, more }: Props) {
  const [open, setOpen] = useState(false);
  const { run, busy, error, pending, start, stop } = test;
  const locked = busy || pending;
  if (!test.available || (!node && !locked && !run && !open)) return null;
  const result = run && finding(run);
  const host = run && new URL(run.url).hostname;
  const Icon = locked ? LoaderCircle : Globe2;
  return <>
    <button type="button" className="bw-link wt-shortcut" aria-haspopup="dialog" onClick={() => setOpen(true)}
      title="对比规则分流和全局代理"><Icon size={14} className={locked ? 'wt-spin' : ''}/>
      {locked ? '实测中' : '网站实测'}
    </button>
    {open && createPortal(<Sheet className="wt-quick" close={() => setOpen(false)}>{dismiss =>
      <div className="bw-webtest">
        <div className="wt-heading">
          <h3 id="dialog-title"><Globe2 size={18}/>网站实测</h3>
          <button type="button" className="bw-link" aria-label="关闭网站实测" onClick={dismiss}><X size={18}/></button>
        </div>
        <div className="wt-instructions">
          <strong>{server ? 'Linux 服务器' : '本机'} · {node || '未选择节点'}</strong>
          点选网站，对比规则分流和全局代理的首次响应。当前连接保持不变。
        </div>
        <div className="wt-sites" role="group" aria-label="立即实测">
          {targets.map(([name, url]) => <button type="button" key={url} disabled={locked || !node}
            data-active={host === url || (locked && test.url === url)} onClick={() => void start({ url, seconds: 0 })}>
            <b>{name}</b><small>{url}</small>
          </button>)}
        </div>
        {error && <div className="wt-note" data-issue="true" role="alert"><CircleAlert size={15}/>{error}</div>}
        {run && <div className="wt-summary">
          <div className="wt-heading"><strong>{host}</strong>
            <span>{new Date(run.startedAt).toLocaleTimeString('zh-CN', { hour12: false })} · {run.node}</span></div>
          <WebsitePaths run={run}/>
        </div>}
        <div className="wt-verdict" role="status" data-issue={result?.warn}>
          {result?.title || (locked ? '正在准备实测…' : 'Codex 测试 chatgpt.com，不会访问登录后的会话。')}
        </div>
        <div className="wt-heading wt-footer">
          {busy ? <button className="bw-button" disabled={pending} type="button" onClick={() => void stop()}>
            <Square size={14}/>停止实测</button>
            : run && node && <button className="bw-button" disabled={pending} type="button"
                title="首次响应后等待 60 秒，再用同一条连接复测"
                onClick={() => void start({ url: run.url, seconds: 60 })}><Timer size={15}/>长连接测试 · 1 分钟</button>}
          <button type="button" className="bw-link" onClick={() => { setOpen(false); more(); }}>
            {run || locked ? '查看详情' : '自定义网址与时长'}<ArrowRight size={15}/>
          </button>
        </div>
      </div>}
    </Sheet>, document.body)}
  </>;
}
