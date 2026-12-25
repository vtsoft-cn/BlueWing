import React, { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, Github, ShieldCheck, Tag } from 'lucide-react';
import logo from '../../images/compact.svg';
import { toast } from '../components/Toast';

const project = 'https://github.com/vtsoft-cn/BlueWing';
const links = [
  ['版本更新', '/releases', Tag], ['项目主页', '', Github],
  ['隐私说明', '/blob/main/PRIVACY.md', ShieldCheck], ['开源许可', '/blob/main/COPYRIGHT.md', BookOpen],
] as const;

export function About({ coreVersion }: { coreVersion: string }) {
  const [version, setVersion] = useState('');
  useEffect(() => {
    window.electronAPI?.system?.getAppVersion?.().then(setVersion).catch(() => {});
  }, []);
  return <section className="bw-card bw-about">
    <img alt="" width={94} height={94} src={logo} draggable={false}/>
    <h2>BlueWing Connect</h2>
    <p>{version && 'v' + version + ' · '}Windows</p>
    <div className="bw-about-links">
      {links.map(([label, path, Icon]) => <button className="bw-button" key={path}
        onClick={() => window.electronAPI.system.openExternal(project + path).catch(() => toast.error('无法打开链接'))}>
        <Icon size={17}/>{label}<ArrowUpRight size={14}/>
      </button>)}
    </div>
    <p>路由核心 · {coreVersion}</p>
  </section>;
}
