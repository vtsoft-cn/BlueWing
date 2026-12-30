import { useCallback, useEffect, useRef, useState } from 'react';
import { SplitRoute } from '../../renderer/components/NetworkGlyphs';
import { AlertCircle, CheckCircle2, ChevronRight, House, LogOut, Network, Palette, Plus, RefreshCw,
  Server, Settings as Gear, Terminal, X } from 'lucide-react';
import { DEFAULT_SCENE } from '../../types/appearance';
import { RailArt } from '../../renderer/appearance/RailArt';
import { NavigationLens } from '../../renderer/appearance/NavigationLens';
import { useMenuMarker } from '../../renderer/hooks/useMenuMarker';
import { Segment } from '../../renderer/components/Segment';
import { ConnectionReport } from '../../renderer/overview/ConnectionReport';
import { WebsiteTest } from '../../renderer/overview/WebsiteTest';
import { ActivityCapsule } from '../../renderer/components/ActivityCapsule';
import { useWebsiteActivity } from '../../renderer/overview/useWebsiteActivity';
import { useWebsiteTest } from '../../renderer/overview/useWebsiteTest';
import { website, quality, lookupRules } from './client';
import { QualityPanel, useQuality } from '../../renderer/overview/QualityPanel';
import { AppearanceCard, Brand, ThemeEditor, useMedia, type Theme } from './Appearance';
import { Editor, Logs, Nodes, Rules, Settings, type DialogState, type Run } from './Panels';
import { useWebPreview } from './RouteReview';
import { Dashboard } from './Dashboard';
import { EnterprisePage } from './Enterprise';
import { CompanySheet, type CompanyDialog } from './CompanySheet';
import type { Command, Snapshot } from '../contract';

const navigation = [
  {id:'dashboard', label:'首页', title:'网络概览', Icon:House},
  {id:'nodes', label:'节点', title:'节点管理', Icon:Server},
  {id:'vpn', label:'企业', title:'VPN 接入', Icon:Network},
  {id:'routing', label:'分流', title:'网站分流', Icon:SplitRoute},
  {id:'logs', label:'日志', title:'运行日志', Icon:Terminal},
  {id:'settings', label:'设置', title:'设置', Icon:Gear},
] as const;
export type Page = typeof navigation[number]['id'];
export type Navigate = (page: Page) => void;
const groups = [
  ['连接', navigation.slice(0,3)], ['分流', [navigation[3]]],
  ['工具', [navigation[4]]], ['偏好', [navigation[5]]],
] as const;

const commandTitles: Record<Command['op'], string> = {
  forgetSync:'已清除保留的订阅和主备关系',
  undo:'已撤销上次分流更改',
  'vpn.save':'已保存企业接入', 'vpn.remove':'已删除企业接入', 'vpn.discover':'已获取认证入口',
  'vpn.connect':'正在连接企业 VPN', 'vpn.disconnect':'已断开企业接入',
  'vpn.respond':'已提交验证', 'vpn.reprobe':'已开始复测',
  retryNetwork:'已开始检查网络和节点', start:'代理已启动', stop:'代理已停止', restart:'代理已重启', select:'已选择节点', rename:'已修改节点名称',
  import:'导入成功', remove:'已删除节点', mode:'已切换路由模式', rule:'已保存规则', deleteRule:'已删除规则', save:'设置已保存',
};

function Navigation({page, navigate, wide}: {page: Page; navigate: Navigate; wide:boolean}) {
  const {root, marker} = useMenuMarker(wide ? page : '');
  if (!wide) return <nav aria-label="主导航" className="dock">
    <Segment className="dock-track" data-follow-touch="" value={page} aria-label="切换页面">
      {navigation.map(({id, label, Icon}) =>
        <button key={id} data-nav={id} aria-label={id==='vpn'?'企业 VPN':undefined} onClick={() => navigate(id)} aria-current={page === id ? 'page' : undefined}>
          <Icon size={20} strokeWidth={1.8}/>{label}
        </button>)}
      <NavigationLens dock/>
    </Segment>
  </nav>;
  return <aside className="bw-sidebar">
    <Brand/>
    <nav aria-label="主导航">
      <div className="bw-nav-list" ref={root}>
        <span className="bw-nav-marker" aria-hidden="true" ref={marker}><NavigationLens/></span>
        {groups.map(([group, items]) => <section key={group} aria-label={group}>
          <h2>{group}</h2>
          {items.map(({id, label, title, Icon}) =>
            <button type="button" key={id} data-nav={id} aria-current={page === id ? 'page' : undefined}
              onClick={() => navigate(id)}><Icon size={17} strokeWidth={1.8}/>{id === 'routing' || id === 'vpn' ? title : label}</button>)}
        </section>)}
      </div>
    </nav>
  </aside>;
}

export function Console({ data, busy, run, sync, signOut, error, showLogs, theme }: {
  data: Snapshot; busy: boolean; run: Run; sync: () => Promise<void>; signOut: () => Promise<void>;
  error: string; showLogs: (logs: boolean) => void; theme: Theme;
}) {
  const [{page, direction}, go] = useState<{page: Page; direction: 'forward' | 'back'}>({page:'dashboard', direction:'forward'});
  const [dialog, open] = useState<DialogState>();
  const test = useWebsiteTest(website, true);
  const [testing, setTesting] = useState<'rules'|'diagnosis'|'website'>(test.busy?'website':'rules');
  const [company, prompt] = useState<CompanyDialog>();
  const [focusId, focusCompany] = useState('');
  const shown = useRef(new Map<string,string>());
  const [note, notify] = useState<{text: string; failed: boolean}>();
  const [loading, spin] = useState(false);
  const [operation, track] = useState<Command['op']>();
  const wide = useMedia('(min-width: 960px) and (min-height: 520px) and (orientation: landscape) and (pointer: fine)');
  const timeout = useRef<number | undefined>(undefined);
  const info = useCallback((text: string, failed = false) => {
    clearTimeout(timeout.current);
    notify({text, failed});
    timeout.current = window.setTimeout(() => notify(undefined), failed ? 7000 : 3000);
  }, []);
  useEffect(() => () => clearTimeout(timeout.current), []);
  useEffect(() => {
    // Only the initiating tab receives the challenge. A dismissed prompt can
    // be reopened from the row, and the next round opens automatically.
    if (company || dialog || busy) return;
    const item = data.companies.find(({profile,status}) => status.challenge &&
      shown.current.get(profile.id) !== status.challenge.id);
    if (item) {
      shown.current.set(item.profile.id, item.status.challenge!.id);
      prompt({action:'verify',item});
    }
  }, [data.companies,company,dialog,busy]);
  const preview=useWebPreview(data);
  const compare=useQuality(quality);
  const submit: Run = async cmd => {
    if (!await preview.confirm(cmd)) throw new Error('已取消更改');
    track(cmd.op);
    try {
      const next = await run(cmd);
      info(cmd.op==='vpn.disconnect' && company?.action==='release' ? '已恢复普通分流' : commandTitles[cmd.op]);
      return next;
    }
    finally { track(undefined); }
  };
  const act = (cmd: Command) => void submit(cmd).catch(e => { if (e.message!=='已取消更改') info(e.message, true); });
  const index = navigation.findIndex(item => item.id === page);
  const navigate: Navigate = target => {
    if (target === page) return;
    // A completed action shouldn't cover the first controls of the next page.
    // Leave failures visible long enough to read and dismiss.
    if (note && !note.failed) {
      clearTimeout(timeout.current);
      notify(undefined);
    }
    if (target === 'routing' && !test.busy && !test.run) setTesting('rules');
    showLogs(target === 'logs');
    go({page:target, direction:navigation.findIndex(item => item.id === target) > index ? 'forward' : 'back'});
  };
  const site = useWebsiteActivity(test, page !== 'dashboard' && !(page === 'routing' && testing === 'website'),
    () => { navigate('routing'); setTesting('website'); });
  const common = { data, act, busy, open };
  const showCompany = (id = '') => { focusCompany(id); navigate('vpn'); };
  const scene = theme.value.scene ?? DEFAULT_SCENE;
  const editLook = () => open({type:'appearance'});
  const home = page === 'dashboard';
  const siteTabs = page === 'routing' && <Segment className="web-site-tabs" value={testing} aria-label="网站分流工具">
    <button aria-pressed={testing==='rules'} onClick={() => setTesting('rules')}>分流规则</button>
    <button aria-pressed={testing==='diagnosis'} onClick={() => setTesting('diagnosis')}>连接排查</button>
    <button aria-pressed={testing==='website'} onClick={() => setTesting('website')}>网站实测</button>
  </Segment>;
  return <div className="bw-workspace web-console" data-layout={wide ? 'rail' : 'dock'}>
    <div className="bw-wallpaper" aria-hidden="true" data-wall={scene}><RailArt scene={scene}/></div>
    <div className="bw-layout">
      <Navigation page={page} navigate={navigate} wide={wide}/>
      <div className="bw-desk">
        <header>
          <div className="service-status">
            {!wide && (home ? <Brand compact/> : <h2>{navigation[index].title}</h2>)}
            <span className={'status ' + (error ? 'warn' : 'ok')} title={data.host}>
              <i/>{error ? '管理端离线' : '管理端在线'}
            </span>
            {wide && <span className="host">{data.host} · Linux {data.arch}</span>}
          </div>
          <ActivityCapsule page={page} items={[site]}/>
          <div className="bw-head-actions">
            <button className="icon" aria-label="主题与动效" title="主题与动效" onClick={editLook}><Palette/></button>
            <button className="icon" aria-label="刷新" title="刷新" disabled={loading} onClick={async () => {
              spin(true);
              try { await Promise.all([sync(), new Promise(resolve => setTimeout(resolve,450))]); }
              finally { spin(false); }
            }}><RefreshCw className={loading ? 'spin' : ''}/></button>
            <button className="icon logout" onClick={signOut} aria-label="退出登录" title="退出登录">
              <LogOut/>{wide && <span>退出登录</span>}
            </button>
          </div>
        </header>
        {error && <p role="alert">{error} 下方为上次获取的状态。</p>}
        <main key={page} data-page={page} tabIndex={-1}>
          <div className="bw-content web-page" data-direction={direction}>
            {wide && <div className="bw-titlebar"><h2>{navigation[index].title}</h2>
              {siteTabs}
              {home && <div className="bw-head-actions">
                <button className="bw-link" onClick={() => navigate('logs')}><Terminal size={15}/>运行日志</button>
                <button className="bw-button" onClick={() => open({type:'import'})}><Plus size={16}/>导入节点</button>
              </div>}
            </div>}
            {data.undoId && (page==='routing'||page==='settings') && <aside className="bw-policy-undo">
              <span>{data.startedAt&&!data.vpnOnly?'公网分流已应用':'公网分流已保存 · 下次启动生效'}</span>
              <button className="bw-link" disabled={busy} onClick={()=>act({op:'undo',id:data.undoId!})}>撤销上次分流更改</button></aside>}
            {home && <Dashboard {...common} website={test} more={()=>{navigate('routing');setTesting('website');}} navigate={navigate} info={info} showCompany={showCompany} prompt={prompt}
              operation={operation} theme={theme} inspect={()=>{navigate('routing');setTesting('diagnosis');}}/>}
            {page === 'nodes' && <><Nodes {...common} refreshed={()=>void sync()}/>
              {data.nodes.length>0 && <QualityPanel test={compare} nodes={data.nodes} selected={data.selected} server
                onSelect={(id,comparison)=>act({op:'select',id,comparison})}/>}</>}
            {page === 'vpn' && <EnterprisePage data={data} busy={busy} prompt={prompt} selected={focusId}
              select={focusCompany} act={act} logs={() => navigate('logs')}/>}
            {page === 'routing' && <>
              {!wide && siteTabs}
              {testing==='diagnosis'?<ConnectionReport lookup={lookupRules} policy={data.publicPolicy} running={!!data.startedAt&&!data.vpnOnly}
                ctx={{hasProxy:!!data.selected,names:Object.fromEntries(data.nodes.map(n=>[n.id,n.name]))}}
                recovery={data.recovery} events={data.activity} now={data.serverTime}
                retry={()=>act({op:'retryNetwork'})} logs={()=>navigate('logs')}
                testing={test.busy||test.pending} onTest={origin=>{test.edit(origin);setTesting('website');}}/>:testing==='website' ? <WebsiteTest test={test} server node={data.nodes.find(n => n.id === data.selected)?.name}
                onRules={() => setTesting('rules')} onNodes={() => navigate('nodes')}/> : <Rules {...common}/>}
            </>}
            {page === 'logs' && <Logs events={data.events}/>}
            {page === 'settings' && <div className="settings-grid">
              <AppearanceCard theme={theme} edit={editLook}/>
              <Settings data={data} run={submit} busy={busy}/>
              <section className="bw-card panel instructions">
                <h3>在 Linux 上使用</h3><p>{data.host} · {data.arch} · BlueWing v{data.version}</p>
                <p>在服务器终端中运行以下命令，让支持代理环境变量的程序使用此代理。</p>
                <code>export https_proxy=http://127.0.0.1:{data.prefs.port} http_proxy=http://127.0.0.1:{data.prefs.port}</code>
                <p>忘记管理密码时，请在安装目录执行 <code>./bluewing-web reset-password</code>。重置后所有页面需重新登录。</p>
                <a className="bw-link" href="https://github.com/vtsoft-cn/BlueWing" target="_blank" rel="noreferrer">
                  项目主页<ChevronRight size={14}/></a>
              </section>
            </div>}
          </div>
        </main>
      </div>
    </div>
    {note && <div className={'bw-card toast' + (note.failed ? ' bad' : '')} role="status">
      {note.failed ? <AlertCircle size={18}/> : <CheckCircle2 size={18}/>}{note.text}
      <button aria-label="关闭提示" className="icon" onClick={() => notify(undefined)}><X/></button></div>}
    {company && <CompanySheet dialog={company} data={data} run={submit} busy={busy}
      close={() => prompt(undefined)} select={focusCompany}/>}
    {dialog && (dialog.type === 'appearance' ? <ThemeEditor theme={theme} close={() => open(undefined)}/> :
      <Editor dialog={dialog} data={data} run={submit} busy={busy} close={() => open(undefined)}/>)}
    {preview.dialog}
  </div>;
}
