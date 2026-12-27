import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Scene } from '../../renderer/appearance/Scene';
import { ControlMount } from '../../renderer/appearance/ControlMount';
import { DEFAULT_SCENE } from '../../types/appearance';
import { Brand, ThemeButton, type Theme } from './Appearance';
import { login } from './client';

export function Login({ onLogin, reason, theme }: { onLogin: () => void; reason: string; theme: Theme }) {
  const [visible, show] = useState(false);
  const [busy, wait] = useState(false);
  const [error, report] = useState(reason);
  const secure = location.protocol === 'https:';
  const {value, dark} = theme;
  const live = value.ambient && !value.reducedMotion && !theme.systemReduced;
  return <div className="bw-workspace login">
    <section className="bw-card bw-page-enter">
      <div className="bw-gateway-main">
        <Scene id={value.scene || DEFAULT_SCENE} active={live} signal={{daylight: !dark, state:'offline'}}/>
        <div className="bw-outlet-details">
          <Brand compact/>
          <h2>登录管理端</h2>
          <p>Linux · 网页管理</p>
        </div>
        <ControlMount value={value} active={live}><span className="lock"><LockKeyhole/></span></ControlMount>
      </div>
      <div className="login-body">
      <div className="loginHost"><ShieldCheck size={16} />{secure ? 'HTTPS' : '本机访问'}<span>{location.host}</span><ThemeButton theme={theme}/></div>
      <form onSubmit={async e => {
        e.preventDefault();
        if (busy) return;
        wait(true);
        const form = e.currentTarget;
        try {
          await login(String(new FormData(form).get('password')));
          form.reset();
          onLogin();
        } catch (e) { report((e as Error).message); }
        finally { wait(false); }
      }}>
        <label htmlFor="password">管理密码</label>
        <div className="secret field"><KeyRound size={18} />
          <input id="password" name="password" placeholder="输入服务器生成的密码" type={visible ? 'text' : 'password'}
            required maxLength={128} autoComplete="current-password" />
          <button className="icon" type="button" aria-label={visible ? '隐藏密码' : '显示密码'} onClick={() => show(!visible)}>
            {visible ? <EyeOff /> : <Eye />}</button>
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="bw-primary wide" disabled={busy}>{busy ? <LoaderCircle className="spin" /> : <>登录<ArrowRight size={17}/></>}</button>
      </form>
      <details><summary><LockKeyhole size={15} />忘记管理密码</summary>
        <p>在服务器安装目录中，以启动服务的用户运行以下命令。原密码和已登录的会话将失效。</p>
        <code>./bluewing-web reset-password</code>
      </details>
      </div>
    </section>
  </div>;
}
