import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LoaderCircle } from 'lucide-react';
import { ApiError, execute, forget, logout, refresh, signedIn } from './client';
import { Login } from './Login';
import type { Command, Snapshot } from '../contract';
import { listenForChoiceDrags } from '../../renderer/hooks/choiceDrag';
import { listenForIconMotion } from '../../renderer/appearance/iconMotion';
import { useAppearance } from './Appearance';
import '../../renderer/appearance/backdrop.css';
import '../../renderer/appearance/shell.css';
import '../../renderer/appearance/scene.css';
import '../../renderer/appearance/studio.css';
import '../../renderer/overview/overview.css';
import '../../renderer/components/sync/sync.css';
import '../../renderer/motion.css';
import '../../renderer/appearance/matrix.css';
import '../../renderer/appearance/materials.css';
import '../../renderer/appearance/connection.css';
import '../../renderer/appearance/icons.css';
import '../../renderer/appearance/desktop.css';
import '../../renderer/appearance/classic.css';
import './style.css';
import './enterprise.css';

// Fetch the console alongside the first snapshot. A fresh login only needs the login view.
type ConsoleView = typeof import('./Console').Console;
let loadedConsole: ConsoleView | undefined;
async function loadConsole() {
  return loadedConsole ??= (await import('./Console')).Console;
}

function App() {
  const theme = useAppearance();
  useLayoutEffect(() => listenForIconMotion(document.getElementById('root')!), []);
  useEffect(() => listenForChoiceDrags(), []);
  const [session, setSession] = useState(signedIn);
  const [message, reason] = useState('');
  const [data, show] = useState<Snapshot>();
  const [Console, setConsole] = useState<ConsoleView>();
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
      const [next, view] = await Promise.all([refresh(logs), loadConsole()]);
      if (gen === generation.current) {
        setConsole(() => view);
        show(next);
        alert('');
      }
    } catch (e) { if (gen === generation.current) fail(e); }
  }
  const confirming = data?.companies.some(({status:{state}}) =>
    !['idle','failed','connected'].includes(state));
  useEffect(() => {
    if (!session) return;
    let disposed = false;
    let timer: number;
    const tick = async () => {
      if (!document.hidden) await sync();
      if (!disposed) timer = window.setTimeout(tick, confirming ? 850 : logs ? 2500 : 5000);
    };
    const focus = () => { if (!document.hidden) void sync(); };
    void tick();
    document.addEventListener('visibilitychange', focus);
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener('visibilitychange', focus); };
  }, [session, logs, confirming]);

  async function run(command: Command) {
    if (pending.current || !data) throw Error('正在执行其他操作。');
    const gen = ++generation.current;
    pending.current = true;
    working(true);
    try {
      const next = await execute(command, data.revision);
      if (gen === generation.current) { show(next); alert(''); }
      return next;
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
  if (!session) return <Login theme={theme} onLogin={() => setSession(true)} reason={message} />;
  if (!data || !Console) return <div className="bw-workspace loading">{error ?
    <><p role="alert">{error}</p><button className="bw-primary" onClick={sync}>重试</button><button className="bw-button" onClick={signOut}>退出</button></> :
    <LoaderCircle className="spin" />}</div>;
  return <Console theme={theme} data={data} run={run} busy={busy || data.busy} error={error}
    sync={sync} signOut={signOut} showLogs={showLogs} />;
}

createRoot(document.getElementById('root')!).render(<App />);
