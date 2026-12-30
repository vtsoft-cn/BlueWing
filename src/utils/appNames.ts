/** Names are presentation only. Never use them for traffic keys or routing. */
const apps = new Map<string, string>([
  ['chrome','Google Chrome'], ['msedge','Microsoft Edge'], ['msedgewebview2','Microsoft Edge WebView2'],
  ['firefox','Mozilla Firefox'], ['onedrive','Microsoft OneDrive'], ['code','Visual Studio Code'],
  ['code - insiders','Visual Studio Code Insiders'], ['devenv','Visual Studio'], ['git','Git'],
  ['githubdesktop','GitHub Desktop'], ['cmd','命令提示符'], ['powershell','Windows PowerShell'],
  ['pwsh','PowerShell'], ['explorer','文件资源管理器'], ['svchost','Windows 服务主机'],
  ['system','Windows 系统'], ['wsl','Windows 子系统 Linux'], ['telegram','Telegram'],
  ['wechat','微信'], ['weixin','微信'], ['wxwork','企业微信'], ['feishu','飞书'], ['lark','飞书'],
  ['qq','QQ'], ['dingtalk','钉钉'], ['steam','Steam'], ['discord','Discord'],
  ['node','Node.js'], ['figma','Figma'], ['spotify','Spotify'], ['codex','Codex'],
  ['chatgpt','ChatGPT'], ['xftp','Xftp'], ['xshell','Xshell'], ['bluewing','BlueWing'],
  ['bluewing connect','BlueWing Connect'], ['bluewing-vpn-core','BlueWing 企业 VPN'],
  ['sing-box','sing-box'], ['electron','Electron'], ['curl','curl'],
]);

export function nativeProcessName(name: string): boolean {
  return !!name.trim() && name !== '.' && name !== '..' && name.length <= 255 && !/[\\/\u0000-\u001f\u007f]/.test(name);
}

export function processFile(raw: string) {
  return raw.trim().split(/[\\/]/).at(-1) || '';
}

export function appName(raw: string, description?: string, product?: string) {
  const short = processFile(raw).replace(/\.exe$/i, '');
  if (!short) return '未识别应用';
  const fallback = apps.get(short.toLowerCase());
  // System descriptions follow the language of the executable, which
  // can differ from the UI language (e.g. Host Process for Windows Services).
  if (/^(?:svchost|explorer)$/i.test(short) && fallback) return fallback;
  const usable = (input?: string) => {
    const name = input?.trim().replace(/\.exe$/i, '');
    if (!name || name.length > 100 || /[\u0000-\u001F\u202A-\u202E\u2066-\u2069]/.test(name) ||
        /^(?:application|electron|microsoft(?:®)? windows.*(?:system|操作系统)|nw\.js|chromium)$/i.test(name) ||
        name.toLowerCase() === short.toLowerCase()) return undefined;
    return name;
  };
  // Some vendors put a full marketing sentence in FileDescription.
  const desc = usable(description);
  return desc && desc.length <= 38 && !desc.includes(': ') ? desc : fallback || usable(product) || desc || short;
}
