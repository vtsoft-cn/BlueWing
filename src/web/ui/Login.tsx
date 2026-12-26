import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import logo from '../../images/png/bluewing.png';
import { login } from './client';

export function Brand() {
  return <div className="brand"><img src={logo} alt="" /><div>BlueWing<small>Connect</small></div></div>;
}

export function Login({ onLogin, reason }: { onLogin: () => void; reason: string }) {
  const [visible, show] = useState(false);
  const [busy, wait] = useState(false);
  const [error, report] = useState(reason);
  const secure = location.protocol === 'https:';
  return <div className="login">
    <section>
      <Brand />
      <h1>登录管理端</h1>
      <div className="loginHost"><ShieldCheck size={16} />{secure ? 'HTTPS' : '本机访问'}<span>{location.host}</span></div>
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
        <button className="primary wide" disabled={busy}>{busy ? <LoaderCircle className="spin" /> : <>登录<ArrowRight /></>}</button>
      </form>
      <details><summary><LockKeyhole size={15} />忘记管理密码</summary>
        <p>在服务器安装目录中，以启动服务的用户运行以下命令。原密码和已登录的会话将失效。</p>
        <code>./bluewing-web reset-password</code>
      </details>
    </section>
  </div>;
}
