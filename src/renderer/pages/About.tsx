import { desktopLabel, linux } from '../platform';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, CheckCircle2, ChevronRight, Download, Github, RefreshCw, ShieldCheck, Tag, X } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { Toggle } from '../components/Preferences';
import { useAppUpdates } from '../hooks/useAppUpdates';
import { toast } from '../components/Toast';

const project = 'https://github.com/vtsoft-cn/BlueWing';
const links = [
  ['历史版本', '/releases', Tag], ['项目主页', '', Github],
  ['隐私说明', '/blob/main/PRIVACY.md', ShieldCheck], ['开源许可', '/blob/main/COPYRIGHT.md', BookOpen],
] as const;

const ReleaseNotes = React.memo(function ReleaseNotes({ notes }: { notes: string }) {
  // Render release text as text only, including unusual Markdown. Avoid a
  // large DOM on long changelogs without cutting off the end of the notes.
  const lines = notes.split('\n', 501);
  if (lines.length > 500) return <div style={{ whiteSpace: 'pre-wrap' }}>{notes}</div>;
  return <>{lines.map(line => line.trim()).filter(Boolean).map((line, i) =>
    /^[-*] /.test(line) ? <div key={i} className="bw-update-point">{line.slice(2)}</div>
      : <strong key={i}>{line}</strong>)}</>;
});

function Updates({ autoCheck, onAutoCheck }: { autoCheck: boolean; onAutoCheck: (enabled: boolean) => void }) {
  const { phase, version, notes, size, received = 0, error } = useAppUpdates();
  const [details, setDetails] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const checking = phase === 'checking';
  const loading = phase === 'downloading';
  const ready = phase === 'ready' || phase === 'installing' || phase === 'opened';
  useEffect(() => {
    if (autoCheck) window.electronAPI?.updates?.check('auto').catch(() => {});
  }, [autoCheck]);
  useEffect(() => {
    if (!version) setDetails(false);
  }, [version]);
  const run = (action: 'check' | 'download' | 'cancel' | 'install') => () => {
    window.electronAPI.updates[action]().catch(() => toast.error('更新操作未完成，请重试'));
  };
  const mb = (bytes: number) => (bytes / 1024 ** 2).toFixed(1) + ' MB';
  const title = checking ? '正在检查更新…' : ready ? 'v' + version + ' 已下载'
    : loading ? '正在下载 v' + version : version ? '新版本 v' + version
    : phase === 'current' ? '已是最新版本' : '应用更新';
  const action = (location: 'summary' | 'dialog') => {
    if (loading) return <button className="bw-update-action" aria-label="取消下载" onClick={run('cancel')}>
      <X size={14}/>取消</button>;
    if (ready) return <button className="bw-update-action" aria-label="安装更新" disabled={phase === 'installing'} onClick={run('install')}>
      {phase === 'installing' ? '校验中…' : phase === 'opened' ? '重新打开' : '安装'}</button>;
    const compact = location === 'summary';
    if (version && (compact || !checking)) return <button type="button" className={compact ? 'bw-primary' : 'bw-update-action'}
      aria-label="下载更新" title={'下载 v' + version} disabled={checking} onClick={run('download')}>
      <Download size={compact ? 17 : 14} aria-hidden/>{!compact && '下载'}</button>;
    return <button className="bw-update-action" onClick={run('check')} disabled={checking}>
      <RefreshCw size={13} className={checking ? 'animate-spin' : ''}/>{error ? '重试' : '检查更新'}</button>;
  };
  const percent = size ? Math.min(100, Math.floor(received / size * 100)) : 0;
  const progress = loading && <progress aria-label="下载进度" value={received} max={size}/>;
  const detail = ready ? 'SHA-256 校验通过' : loading
    ? <><b className="bw-update-percent">{percent}%</b>{mb(received)} / {mb(size ?? 0)}</> : size ? mb(size) : '';
  return <div className="bw-app-update">
    <div className="bw-update-summary">
      <div className="bw-update-info">
        <h3 role="status">{phase === 'current' && <CheckCircle2 size={16}/>}{title}</h3>
        {version && <div className="bw-update-meta">
          {detail && <span>{detail}</span>}
          <button type="button" className="bw-link" aria-haspopup="dialog" ref={trigger}
            onClick={() => setDetails(true)}>更新详情<ChevronRight size={12} aria-hidden/></button>
        </div>}
      </div>
      <div className="bw-update-actions" role="group" aria-label="更新操作">
        {version && !loading && <button type="button" className="bw-button" aria-label="重新检查" title="重新检查更新"
          disabled={checking || phase === 'installing'} onClick={run('check')}>
          <RefreshCw size={16} aria-hidden className={checking ? 'animate-spin' : ''}/>
        </button>}
        {action('summary')}
      </div>
    </div>
    {progress}
    {error && <p role="alert">{error}</p>}
    {details && version && <Portal><ModalShell onClose={() => {
      setDetails(false);
      trigger.current?.focus({ preventScroll: true });
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="bw-update-heading" className="bw-card bw-update-dialog"
        onKeyDown={e => {
          if (e.key !== 'Tab') return;
          const items = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,[tabindex="0"]');
          const first = items[0], last = items[items.length - 1];
          if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
          if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
        }}>
        <header>
          <h3 id="bw-update-heading">更新详情</h3>
          <span>v{version}</span>
          <ModalCloseX autoFocus/>
        </header>
        <div key={version} className="bw-update-notes" tabIndex={0} role="region" aria-label="更新内容">
          <ReleaseNotes notes={notes || '此版本暂无更新说明'}/>
        </div>
        <footer>
          {progress}
          {error && <p role="alert">{error}</p>}
          <div><span>{!loading && desktopLabel + ' · '}{detail}</span>{action('dialog')}</div>
        </footer>
      </section>
    </ModalShell></Portal>}
    <Toggle name="自动检查更新" help="仅在发现新版本时提醒"
      checked={autoCheck} update={onAutoCheck}/>
  </div>;
}

export function About({ coreVersion, autoCheck, onAutoCheck }: {
  coreVersion: string;
  autoCheck: boolean;
  onAutoCheck: (enabled: boolean) => void;
}) {
  const [version, setVersion] = useState('');
  useEffect(() => {
    window.electronAPI?.system?.getAppVersion?.().then(setVersion).catch(() => {});
  }, []);
  return <section className="bw-card bw-about">
    <BrandMark size={78}/>
    <h2>BlueWing Connect</h2>
    <p>{version && 'v' + version + ' · '}{desktopLabel}</p>
    {!linux && <Updates autoCheck={autoCheck} onAutoCheck={onAutoCheck}/>}
    <div className="bw-about-links">
      {links.map(([label, path, Icon]) => <button className="bw-button" key={path}
        onClick={() => window.electronAPI.system.openExternal(project + path).catch(() => toast.error('无法打开链接'))}>
        <Icon size={17}/>{label}<ArrowUpRight size={14}/>
      </button>)}
    </div>
    <p>路由核心 · {coreVersion}</p>
  </section>;
}
