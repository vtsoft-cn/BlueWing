import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LoaderCircle } from 'lucide-react';
import { ApiError, execute, forget, logout, refresh, signedIn } from './client';
import { Login } from './Login';
import { Console } from './Console';
import type { Command, Snapshot } from '../contract';
import './style.css';

function App() {
  const [session, setSession] = useState(signedIn);
  const [message, reason] = useState('');
  const [data, show] = useState<Snapshot>();
  const [logs, showLogs] = useState(false);
  const [error, alert] = useState('');
  const [busy, working] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);

  function exit(info = '') {
    generation.current++;
    forget();
    show(undefined);
    reason(info);
    alert('');
    setSession(false);
    showLogs(false);
  }
  function fail(e: unknown) {
    if (e instanceof ApiError && e.status === 401) exit(e.message);
    else alert((e as Error).message);
  }
  async function sync() {
    if (pending.current || !session) return;
    const gen = ++generation.current;
    try {
      const next = await refresh(logs);
      if (gen === generation.current) { show(next); alert(''); }
    } catch (e) { if (gen === generation.current) fail(e); }
  }
  useEffect(() => {
    if (!session) return;
    let disposed = false;
    let timer: number;
    const tick = async () => {
      if (!document.hidden) await sync();
      if (!disposed) timer = window.setTimeout(tick, logs ? 2500 : 5000);
    };
    const focus = () => { if (!document.hidden) void sync(); };
    void tick();
    document.addEventListener('visibilitychange', focus);
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener('visibilitychange', focus); };
  }, [session, logs]);

  async function run(command: Command) {
    if (pending.current || !data) throw Error('正在执行其他操作。');
    const gen = ++generation.current;
    pending.current = true;
    working(true);
    try {
      const next = await execute(command, data.revision);
      if (gen === generation.current) { show(next); alert(''); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) exit(e.message);
      throw e;
    } finally {
      pending.current = false;
      working(false);
      if (gen === generation.current) void sync();
    }
  }
  async function signOut() {
    try { await logout(); exit(); }
    catch { exit('浏览器已退出，服务器未确认退出。'); }
  }
  if (!session) return <Login onLogin={() => setSession(true)} reason={message} />;
  if (!data) return <div className="loading">{error ?
    <><p role="alert">{error}</p><button onClick={sync}>重试</button><button onClick={signOut}>退出</button></> :
    <LoaderCircle className="spin" />}</div>;
  return <Console data={data} run={run} busy={busy || data.busy} error={error}
    sync={sync} signOut={signOut} showLogs={showLogs} />;
}

createRoot(document.getElementById('root')!).render(<App />);
