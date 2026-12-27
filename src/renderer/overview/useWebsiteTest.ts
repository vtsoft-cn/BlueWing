import { useEffect, useRef, useState } from 'react';
import { runningWebsite, type WebsiteAPI, type WebsiteInput, type WebsiteRun } from '../../types/website';
import { websiteInput } from '../../utils/website';

const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': (?:\w+Error|Error): /, '') : '网站实测暂时不可用。';

// Keep the job in the parent across page changes. Refreshing an authenticated
// web tab can resume observation with just an opaque ID, never the target URL.
export function useWebsiteTest(api?: WebsiteAPI, web = false) {
  const [url, updateUrl] = useState('chatgpt.com');
  const [seconds, updateSeconds] = useState<WebsiteInput['seconds']>(0);
  const [run, setRun] = useState<WebsiteRun>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [id, setId] = useState(() => web ? sessionStorage.getItem('bluewing.website') ?? '' : '');
  const revision = useRef(0);
  const lock = useRef(false);
  const busy = !!id;
  function receive(next: WebsiteRun) {
    const active = runningWebsite(next);
    setRun(next);
    setId(active ? next.id : '');
    if (web) {
      if (active) sessionStorage.setItem('bluewing.website', next.id);
      else sessionStorage.removeItem('bluewing.website');
    }
    setError('');
    updateUrl(next.url);
    updateSeconds(next.seconds);
  }
  useEffect(() => {
    if (!api || !id || pending) return;
    let disposed = false, timer: number, failures = 0;
    const current = revision.current;
    async function poll() {
      if (!api || disposed || revision.current !== current) return;
      try {
        const result = await api.read(id);
        if (disposed || revision.current !== current) return;
        failures = 0;
        receive(result);
        if (runningWebsite(result)) timer = window.setTimeout(poll,
          result.rule.stage === 'idle' || result.global.stage === 'idle' ? 1000 : 400);
      } catch (e) {
        if (disposed || revision.current !== current) return;
        setError(message(e));
        if (++failures < 3) timer = window.setTimeout(poll, 1500);
        else {
          setId('');
          setRun(undefined);
          if (web) sessionStorage.removeItem('bluewing.website');
        }
      }
    }
    timer = window.setTimeout(poll, 180);
    return () => { disposed = true; clearTimeout(timer); };
  }, [api, id, pending, web]);

  function edit(next: string, duration = seconds) {
    if (busy || lock.current) return;
    updateUrl(next);
    updateSeconds(duration);
    setError('');
    setRun(undefined);
  }
  async function submit() {
    if (!api || lock.current) return;
    lock.current = true;
    ++revision.current;
    setPending(true);
    setError('');
    try {
      receive(id ? await api.cancel(id) : await api.start(websiteInput({ url, seconds })));
    } catch (e) { setError(message(e)); }
    finally { lock.current = false; setPending(false); }
  }
  return { url, seconds, run, error, pending, busy, edit, submit, available: !!api };
}
