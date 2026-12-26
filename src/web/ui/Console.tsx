import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertCircle, ArrowRight, ChevronRight, Clock3, Copy, ExternalLink, House, ListFilter,
  LoaderCircle, LogOut, Monitor, Network, Plus, Power, RefreshCw, RotateCw, Server, Settings2, SquareTerminal, X } from 'lucide-react';
import { Brand } from './Login';
import { Editor, endpoint, Logs, ModePicker, modes, Nodes, Rules, Settings, type DialogState, type Run } from './Panels';
import type { Command, Snapshot } from '../contract';

const navigation = [
  ['概览', House], ['节点', Server], ['分流', Network], ['日志', SquareTerminal], ['设置', Settings2],
] as const;
const titles = ['运行概览', '节点管理', '分流规则', '运行日志', '服务设置'];
const commandTitles: Record<Command['op'], string> = {
  start:'代理已启动', stop:'代理已停止', restart:'代理已重启', select:'已切换节点', rename:'已修改节点名称',
  import:'导入成功', remove:'已删除节点', mode:'已切换路由模式', rule:'已保存规则', deleteRule:'已删除规则', save:'设置已保存',
};

function Duration({ start }: { start: number | null }) {
  const [now, update] = useState(Date.now);
  useEffect(() => {
    if (!start) return;
    update(Date.now());
    const id = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(id);
  }, [start]);
  const t = start ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
  return <>{[Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(n => String(n).padStart(2, '0')).join(':')}</>;
}

export function Console({ data, busy, run, sync, signOut, error, showLogs }: {
  data: Snapshot; busy: boolean; run: Run; sync: () => Promise<void>; signOut: () => Promise<void>;
  error: string; showLogs: (logs: boolean) => void;
}) {
  const [page, go] = useState(0);
  const [dialog, open] = useState<DialogState>();
  const [note, notify] = useState<{text: string; failed: boolean}>();
  const [loading, spin] = useState(false);
  const timeout = useRef<number | undefined>(undefined);
  const info = useCallback((text: string, failed = false) => {
    clearTimeout(timeout.current);
    notify({text, failed});
    timeout.current = window.setTimeout(() => notify(undefined), failed ? 7000 : 3000);
  }, []);
  useEffect(() => () => clearTimeout(timeout.current), []);
  const submit: Run = async cmd => { await run(cmd); info(commandTitles[cmd.op]); };
  const act = (cmd: Command) => void submit(cmd).catch(e => info(e.message, true));
  const active = data.nodes.find(n => n.id === data.selected);
  const direct = data.mode === 'direct';
  const running = !!data.startedAt;
  const empty = !active && !direct;
  const address = '127.0.0.1:' + data.prefs.port;
  function navigate(index: number) {
    if (index === page) return;
    showLogs(index === 3);
    go(index);
    window.scrollTo(0,0);
  }
  const common = { data, act, busy, open };
  return <div className="shell">
    <aside>
      <Brand />
      <nav>{navigation.map(([title, Icon], index) => <button key={index} onClick={() => navigate(index)}
        aria-current={page === index ? 'page' : undefined}><Icon />{title}</button>)}</nav>
      <div className="bottom">
        <div className="server"><Monitor /><div className="grow"><b>{data.host}</b><p>Linux · {data.arch}</p></div></div>
        <a href="https://github.com/vtsoft-cn/BlueWing/tree/preview/linux-android-tablet" target="_blank" rel="noreferrer">
          BlueWing v{data.version}<ExternalLink /></a>
      </div>
    </aside>
    <main>
      <header><h1>{titles[page]}</h1>
        <div className="right">
          <span className={'status ' + (error ? 'warn' : 'ok')}><i />{error ? '管理端离线' : '管理端在线'}</span>
          <button className="icon" aria-label="刷新" title="刷新" disabled={loading} onClick={async () => {
            spin(true); try { await Promise.all([sync(), new Promise(resolve => setTimeout(resolve,450))]); } finally { spin(false); }
          }}><RefreshCw className={loading ? 'spin' : ''}/></button>
          <button className="logout" onClick={signOut} aria-label="退出登录"><LogOut /><span>退出登录</span></button>
        </div>
      </header>
      {error && <p role="alert">{error} 下方为上次获取的状态。</p>}
      <div className="page" key={page}>
        {page === 0 && <>
          <section className={'hero' + (running ? ' active' : '')}>
            <div className="heroContent">
              <div className="status"><i />{busy ? '处理中' : running ? '代理运行中' : '代理已停止'}</div>
              <h2>{direct ? '本机直连' : active?.name || '添加第一个节点'}</h2>
              <p>{direct ? '使用服务器的默认网络出口' : active ? active.type.toUpperCase() + ' · ' + endpoint(active) : '导入节点分享链接，即可在这台 Linux 上启动代理。'}</p>
              <div className="heroButtons">
                <button className={running ? 'stop' : 'power'} disabled={busy} onClick={() => empty ? open({type:'import'}) : act({op:running?'stop':'start'})}>
                  {busy ? <LoaderCircle className="spin"/> : empty ? <Plus /> : <Power />}
                  {empty ? '导入节点' : running ? '停止代理' : '启动代理'}
                </button>
                {running ? <button disabled={busy} onClick={() => act({op:'restart'})}><RotateCw />重启</button> :
                  !empty && <button onClick={() => navigate(1)}>节点管理<ArrowRight /></button>}
              </div>
            </div>
          </section>
          <div className="metrics">
            <section><span><Clock3 />运行时长</span><strong><Duration start={data.startedAt} /></strong></section>
            <section><span><Activity />HTTP / SOCKS5</span><button className="copy" title="复制服务器本机地址" onClick={async () => {
              try { await navigator.clipboard.writeText(address); info('已复制服务器本机代理地址'); }
              catch { info('地址为 ' + address + '，请手动复制'); }
            }}>{address}<Copy /></button></section>
            <section><span><ListFilter />路由模式</span><button className="copy" onClick={() => navigate(2)}>{modes[data.mode]}<ChevronRight /></button></section>
          </div>
          <div className="overview">
            <Nodes {...common} more={() => navigate(1)} />
            <section className="panel quick"><div className="row"><h2>流量出口</h2>
              <button onClick={() => navigate(2)} className="link">配置规则<ChevronRight /></button></div>
              <ModePicker mode={data.mode} busy={busy} set={mode => act({op:'mode',mode})}/>
              <p>{{rule:'局域网和国内地址默认直连，其他流量走所选节点。',global:'局域网直连，其他流量走所选节点。',direct:'所有流量都使用服务器本机网络。'}[data.mode]}</p>
              <div className="divider" />
              <div className="row"><span>自定义规则</span><b>{data.rules.length} 条</b></div>
              <div className="row"><span>广告拦截</span><b>{data.prefs.blockAds ? '已开启' : '已关闭'}</b></div>
              <div className="row"><span>自动启动代理</span><b>{data.prefs.autoStart ? '已开启' : '已关闭'}</b></div>
            </section>
          </div>
        </>}
        {page === 1 && <Nodes {...common} />}
        {page === 2 && <Rules {...common} />}
        {page === 3 && <Logs events={data.events} />}
        {page === 4 && <>
          <Settings data={data} run={submit} busy={busy} />
          <section className="panel instructions">
            <h2>在 Linux 上使用</h2><p>{data.host} · {data.arch} · BlueWing v{data.version}</p>
            <p>让服务器上当前终端中支持代理环境变量的程序使用此代理。</p>
            <code>export https_proxy=http://{address} http_proxy=http://{address}</code>
            <p>密码遗失时，在安装目录执行 <code>./bluewing-web reset-password</code>。重置会退出所有已登录的页面。</p>
          </section>
        </>}
      </div>
    </main>
    {note && <div className={'toast' + (note.failed ? ' bad' : '')} role="status">
      {note.failed ? <AlertCircle /> : <i />}{note.text}<button aria-label="关闭提示" className="icon" onClick={() => notify(undefined)}><X /></button></div>}
    {dialog && <Editor dialog={dialog} run={submit} busy={busy} close={() => open(undefined)} />}
  </div>;
}
