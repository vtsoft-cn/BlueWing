import { finished, firstByte, runningWebsite, websiteModes, type WebsiteMode, type WebsiteRun, type WebsiteSample } from '../types/website';

export const modeNames = { rule: '规则分流', global: '全局代理' };
export const stages = {
  prepare: '准备实测', dns: '解析域名', connect: '建立连接', tls: 'TLS 握手', response: '等待响应',
  idle: '保持空闲', reuse: '复用连接', done: '已完成',
};

// The paths finish independently. Show the next retry only when no request is in flight.
export function nextWebsiteRetry(run: WebsiteRun) {
  const active = websiteModes.map(mode => run[mode]).filter(sample => !finished(sample));
  if (!active.length || active.some(sample => sample.stage !== 'idle')) return;
  return Math.min(...active.map(sample => sample.remaining ?? run.seconds));
}

export const phases = [
  { name: '域名解析', key: 'dns' },
  { name: '建立连接', key: 'connect' },
  { name: 'TLS 握手', key: 'tls' },
  { name: '等待响应', key: 'wait' },
] as const;

export function problem(s: WebsiteSample) {
  switch (s.failure) {
    case 'cancelled': return '已停止';
    case 'private': return '解析到受保护地址，已停止访问';
    case 'invalid': return '仅支持公网网站';
    case 'config': return '无法加载实测配置';
    case 'core': return '实测核心不可用';
    case 'blocked': return '分流规则阻止了访问';
    case 'certificate': return '证书验证失败';
    case 'serverClose': return '网站要求关闭连接';
    case 'closed': return s.stage === 'idle'
      ? '空闲 ' + ((s.idleMs ?? 0) / 1000).toFixed(1) + ' 秒后连接中断'
      : stages[s.stage] + '时连接中断';
    case 'timeout': return stages[s.stage] + '超时';
    case 'network': return stages[s.stage] + '失败';
  }
}

type Finding = { title: string; detail: string; link?: 'rules' | 'dns' | 'nodes'; warn?: boolean };
const unavailable = (status?: number) => status !== undefined && (status < 200 || status >= 300);

function advice(mode: WebsiteMode, s: WebsiteSample): Finding {
  const title = modeNames[mode] + ' · ' + problem(s);
  switch (s.failure) {
    case 'private': case 'invalid':
      return { title, detail: '请换一个公网域名。实测会排除企业资源和内网地址。' };
    case 'blocked':
      return { title, detail: '查看此网站命中的阻止规则，核对它是否符合预期。', link: 'rules' };
    case 'config': case 'core':
      return { title, detail: '请检查节点配置和本地规则文件，确认路由核心与客户端版本匹配。', link: 'nodes' };
    case 'certificate':
      return { title, detail: '请检查系统时间和网站证书，实测已停止发送请求。' };
    case 'serverClose':
      return { title, detail: '网站响应要求关闭连接，无法判断空闲稳定性。可换一个支持长连接的网站再试。' };
    case 'closed':
      if (s.stage === 'idle')
        return { title, detail: '网站、代理或中间网络都可能关闭空闲连接。换一个网站或缩短空闲时间再对比。' };
      return { title, detail: '未收到完整响应。请换一个网站复测，确认问题是否集中在当前节点。', link: 'nodes' };
    default:
      if (s.stage === 'dns') return { title, detail: '请检查 DNS 服务器是否可用，再用另一个域名复测。', link: 'dns' };
      if (s.stage === 'reuse') return { title, detail: '首次请求已收到响应，但原连接未能再次使用。可缩短空闲时间后复测。' };
      if (s.direct) return { title, detail: '这次测试使用了直连。可检查该域名的分流规则。', link: 'rules' };
      return { title, detail: '请更换公网节点或测试另一个网站，判断问题是否只出现在这条线路。', link: 'nodes' };
  }
}

// Only compare successful, equivalent HTTP responses. A fast error page,
// redirect, or early connection close is not evidence of a better path.
export function finding(run: WebsiteRun): Finding {
  if (runningWebsite(run)) return { title: '正在对比两条路径', detail: '可以离开此页面，稍后回来查看结果。' };
  if (websiteModes.some(mode => run[mode].failure === 'cancelled'))
    return { title: '已停止实测', detail: '保留已测得的数据，本次不作速度判断。' };
  if (run.rule.failure && run.rule.failure === run.global.failure && run.rule.stage === run.global.stage) {
    const note = advice('rule', run.rule);
    const cause = run.rule.stage === 'idle' && run.rule.failure === 'closed' ? '空闲期间连接中断' : problem(run.rule);
    return { ...note, title: '两种模式均遇到相同问题 · ' + cause, warn: true };
  }
  for (const mode of websiteModes) {
    const s = run[mode];
    if (s.failure) return { ...advice(mode, s), warn: true };
  }
  const { rule, global } = run;
  if (websiteModes.some(mode => unavailable(run[mode].status) || unavailable(run[mode].reuseStatus))) {
    const redirect = websiteModes.some(mode => [run[mode].status, run[mode].reuseStatus].some(s => s && s >= 300 && s < 400));
    return redirect
      ? { warn: true, title: '网站返回了重定向', detail: '实测只请求初始地址。请使用跳转后的最终网址复测。' }
      : { warn: true, title: '收到非成功响应', detail: '网站可能限制 HEAD 请求或需要登录。请在浏览器核对，暂不比较速度。' };
  }
  const r = firstByte(rule), g = firstByte(global);
  if (r === undefined || g === undefined || rule.status !== global.status || rule.reuseStatus !== global.reuseStatus)
    return { title: '两次响应不一致', detail: '请再次实测，确认两条路径收到相同的响应。', warn: true };
  const diff = Math.abs(r - g);
  if (diff < 100 || diff < Math.min(r, g) * .15)
    return { title: '本次首次响应时间接近', detail: '相差 ' + diff + ' ms，建议保持当前设置。' };
  const slower = r > g ? 'rule' : 'global';
  const faster = slower === 'rule' ? 'global' : 'rule';
  const title = modeNames[faster] + '首次响应快 ' + diff + ' ms';
  const [phase] = phases.map(p => ({ ...p, delta: (run[slower][p.key] ?? 0) - (run[faster][p.key] ?? 0) }))
    .sort((a,b) => b.delta - a.delta);
  const lead = modeNames[slower] + '在' + phase.name + '阶段多用 ' + phase.delta + ' ms。';
  if (phase.key === 'dns') return { title, detail: lead + '建议再测几次，检查 DNS 的解析路径。', link: 'dns' };
  if (rule.direct !== global.direct || rule.outlet !== global.outlet || rule.protocol !== global.protocol)
    return { title, detail: lead + '两种模式的出口不同，请核对网站分流规则。', link: 'rules' };
  return { title, detail: lead + '两种模式显示相同出口，建议多测几次再调整。' };
}
