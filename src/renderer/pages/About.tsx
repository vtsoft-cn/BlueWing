import React, { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, CheckCircle2, Download, Github, RefreshCw, ShieldCheck, Tag } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { Toggle } from '../components/Preferences';
import { useAppUpdates } from '../hooks/useAppUpdates';
import { toast } from '../components/Toast';

const project = 'https://github.com/vtsoft-cn/BlueWing';
const links = [
  ['历史版本', '/releases', Tag], ['项目主页', '', Github],
  ['隐私说明', '/blob/main/PRIVACY.md', ShieldCheck], ['开源许可', '/blob/main/COPYRIGHT.md', BookOpen],
] as const;

function Updates({ autoCheck, onAutoCheck }: { autoCheck: boolean; onAutoCheck: (enabled: boolean) => void }) {
  const { phase, version, notes, size, received = 0, error } = useAppUpdates();
  const checking = phase === 'checking';
  const loading = phase === 'downloading';
  const ready = phase === 'ready' || phase === 'installing' || phase === 'opened';
  const run = (action: 'check' | 'download' | 'cancel' | 'install') => () => {
    window.electronAPI.updates[action]().catch(() => toast.error('更新操作未完成，请重试'));
  };
  const mb = (bytes: number) => (bytes / 1024 ** 2).toFixed(1) + ' MB';
  const title = checking ? '正在检查更新…' : ready ? 'v' + version + ' 已下载'
    : loading ? '正在下载 v' + version : version ? '新版本 v' + version
    : phase === 'current' ? '已是最新版本' : '应用更新';
  return <div className="bw-app-update">
    <div className="bw-update-summary">
      <div>
        <h3 role="status">{phase === 'current' && <CheckCircle2 size={16}/>}{title}</h3>
        {size && <p>{ready ? 'SHA-256 校验通过' : loading ? mb(received) + ' / ' + mb(size)
          : mb(size)}</p>}
      </div>
      {loading ? <button className="bw-button" onClick={run('cancel')}>取消下载</button>
        : ready ? <button className="bw-primary" disabled={phase === 'installing'} onClick={run('install')}>
          {phase === 'installing' ? '准备安装…' : phase === 'opened' ? '重新打开安装程序' : '安装更新'}</button>
        : version && !checking ? <>
          <button className="bw-link" onClick={run('check')} aria-label="重新检查更新"><RefreshCw size={16}/></button>
          <button className="bw-primary" onClick={run('download')}><Download size={16}/>下载更新</button>
        </> : <button className="bw-button" onClick={run('check')} disabled={checking}>
          <RefreshCw size={15} className={checking ? 'animate-spin' : ''}/>检查更新</button>}
    </div>
    {loading && <progress aria-label="下载进度" value={received} max={size}/>}
    {error && <p role="alert">{error}</p>}
    {notes && <div className="bw-update-notes" tabIndex={0} aria-label="更新内容">
      {notes.split('\n').map(line => line.trim()).filter(Boolean).map((line, i) =>
        /^[-*] /.test(line) ? <div key={i} className="bw-update-point">{line.slice(2)}</div>
          : <strong key={i}>{line}</strong>)}
    </div>}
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
    <p>{version && 'v' + version + ' · '}Windows x64</p>
    <Updates autoCheck={autoCheck} onAutoCheck={onAutoCheck}/>
    <div className="bw-about-links">
      {links.map(([label, path, Icon]) => <button className="bw-button" key={path}
        onClick={() => window.electronAPI.system.openExternal(project + path).catch(() => toast.error('无法打开链接'))}>
        <Icon size={17}/>{label}<ArrowUpRight size={14}/>
      </button>)}
    </div>
    <p>路由核心 · {coreVersion}</p>
  </section>;
}
