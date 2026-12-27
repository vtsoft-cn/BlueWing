// Package only the explicit Linux payloads. Never copy the repository bin/,
// local user data, test fixtures, Windows updater or developer node_modules.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync: run } = require('node:child_process');
process.chdir(path.resolve(__dirname, '../..'));
const { arch } = process;
assert(process.platform === 'linux' && ['x64','arm64'].includes(arch));
const debArch = arch === 'x64' ? 'amd64' : 'arm64';
const version = require('../../package.json').version;
require('../github-release.cjs').versionFromTag('v' + version);
const out = path.resolve('release/linux');
const stage = path.resolve('work/linux-package');
const app = 'bluewing-connect';
const desktop = path.join(stage, 'desktop');
const installed = path.join(desktop, 'opt', app);
const resources = path.join(installed, 'resources');
const web = path.join(stage, 'web', 'bluewing-web');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const mkdir = p => fs.mkdirSync(p, { recursive: true });
function file(target, text, mode = 0o644) {
  mkdir(path.dirname(target));
  fs.writeFileSync(target, text, {mode});
}
function copy(source, target, mode = 0o644) {
  mkdir(path.dirname(target));
  fs.copyFileSync(source, target);
  fs.chmodSync(target, mode);
}
function binary(source, target) {
  const fd = fs.openSync(source, 'r');
  const header = Buffer.alloc(20);
  fs.readSync(fd, header);
  fs.closeSync(fd);
  assert.equal(header.toString('hex',0,6), '7f454c460201', source);
  assert.equal(header.readUInt16LE(18), arch === 'x64' ? 62 : 183, source);
  if (target) copy(source, target, 0o755);
}
function common(root) {
  for (const name of ['LICENSE','PRIVACY.md','COPYRIGHT.md','THIRD_PARTY_NOTICES.md','src/LICENSE-MIT','src/README.md'])
    copy(name, path.join(root,name));
  fs.cpSync('LICENSES', path.join(root,'LICENSES'), { recursive:true });
  copy('docs/linux.md',path.join(root,'Linux.md'));
  const commit = process.env.GITHUB_SHA || run('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert.match(commit,/^[a-f0-9]{40}$/);
  file(path.join(root,'SOURCE.txt'), 'https://github.com/vtsoft-cn/BlueWing/tree/' + commit + '\n');
  binary('work/linux-cores/sing-box', path.join(root,'bin/sing-box'));
  const vpn = path.join(root,'bin/bluewing-vpn-core');
  binary('work/linux-cores/bluewing-vpn-core',vpn);
  file(path.join(root,'bin/vpn-core-manifest.json'), JSON.stringify({
    schemaVersion:1, controlProtocol:1, platform:'linux', arch, sha256:sha(vpn),
    upstream:{commit:'5d7f5b11fcf231f72a0ec0d888bf0f2eadcce1da'},
  }));
  for (const tag of ['geosite-cn','geoip-cn','geoip-private','geosite-category-ads-all']) {
    const rule = 'bin/rules/' + tag + '.srs';
    copy(rule, path.join(root,rule));
  }
}

mkdir(out);
mkdir('work');
assert.equal(fs.realpathSync('work'),path.resolve('work'));
if (fs.existsSync(stage)) {
  assert.equal(fs.realpathSync(stage),stage);
  assert(fs.existsSync(path.join(stage,'.bluewing-package')), 'Unexpected staging directory');
  fs.rmSync(stage,{recursive:true});
}
file(path.join(stage,'.bluewing-package'),'preview\n');
const prefix = 'BlueWing-' + version + '-Linux-';
const files = [];
function tar(directory, name, artifact) {
  const dest = path.join(out, artifact + '.tar.gz');
  run('tar',['--owner=0','--group=0','--numeric-owner','-czf',dest,'-C',directory,name]);
  files.push(dest);
}

// The server controls both native cores through pipes. No Electron or desktop helpers.
common(web);
for (const dir of ['server','public']) fs.cpSync('dist-web/' + dir,path.join(web,dir),{recursive:true});
file(path.join(web,'version.txt'),version + '\n');
copy('scripts/linux/bluewing-web',path.join(web,'bluewing-web'),0o755);
binary(process.execPath,path.join(web,'runtime/node'));
copy(path.resolve(path.dirname(process.execPath),'../LICENSE'),path.join(web,'runtime/LICENSE'));
tar(path.dirname(web),'bluewing-web',prefix + 'Web-' + arch);

// Same React app, preload bridge and sandboxed Electron renderer as the desktop client.
const dist = 'node_modules/electron/dist';
assert.equal(fs.readFileSync(dist + '/version','utf8').trim(),require('../../package.json').devDependencies.electron);
binary(dist + '/electron');
fs.cpSync(dist,installed,{recursive:true});
fs.renameSync(path.join(installed,'electron'),path.join(installed,app));
fs.rmSync(path.join(resources,'default_app.asar'),{force:true});
common(resources);
file(path.join(resources,'app/package.json'), JSON.stringify({
  name: app, productName:'BlueWing Connect', version, license:'AGPL-3.0-only', main:'dist/main/index.js'
}));
for (const dir of ['main','preload','utils','types','renderer']) {
  fs.cpSync('dist/' + dir,path.join(resources,'app/dist',dir),{recursive:true});
}
for (const name of ['bluewing','on','off']) {
  copy('src/images/png/' + name + '.png',path.join(resources,'images/png',name + '.png'));
}
copy('scripts/linux/gnome-proxy.py',path.join(resources,'bin/gnome-proxy.py'));
for (const name of [app,'chrome_crashpad_handler','chrome-sandbox']) fs.chmodSync(path.join(installed,name),0o755);
tar(path.dirname(installed),app,prefix + 'Desktop-' + arch);

file(path.join(desktop,'usr/share/applications/bluewing-connect.desktop'),[
  '[Desktop Entry]','Type=Application','Name=BlueWing Connect','Comment=BlueWing desktop network client',
  'Exec=/opt/bluewing-connect/bluewing-connect','Icon=bluewing-connect','Terminal=false','Categories=Network;',
  'StartupWMClass=bluewing-connect','',
].join('\n'));
copy('src/images/png/bluewing.png',path.join(desktop,'usr/share/pixmaps/bluewing-connect.png'));
mkdir(path.join(desktop,'usr/bin'));
fs.symlinkSync('/opt/bluewing-connect/bluewing-connect',path.join(desktop,'usr/bin/bluewing-connect'));
file(path.join(desktop,'DEBIAN/control'),[
  'Package: bluewing-connect', 'Version: ' + version.replace('-','~'), 'Architecture: ' + debArch, 'Section: net',
  'Priority: optional', 'Maintainer: BlueWing <noreply@github.com>',
  'Depends: libc6 (>= 2.31), libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libxtst6, libasound2 | libasound2t64, libgbm1, libnotify4, libdrm2, libsecret-1-0, libxkbcommon0, libxrandr2, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libxcomposite1, libxdamage1, libxfixes3, libcups2 | libcups2t64, libx11-6, libxcb1, libxext6, libdbus-1-3, ca-certificates, curl, util-linux',
  'Recommends: gnome-keyring, python3-gi, gsettings-desktop-schemas, fonts-noto-cjk',
  'Homepage: https://github.com/vtsoft-cn/BlueWing','Description: BlueWing Connect Linux desktop',
  ' Manage proxy nodes, split routing and corporate network access.','',
].join('\n'));
// Only the distro-installed, root-owned sandbox has setuid. Never disable Chromium's sandbox.
fs.chmodSync(path.join(installed,'chrome-sandbox'),0o4755);
const deb = path.join(out,prefix + 'Desktop-' + arch + '.deb');
run('dpkg-deb',['--root-owner-group','-Zxz','-z3','--threads-max=2','--build',desktop,deb],{stdio:'inherit'});
files.push(deb);
file(path.join(out,'SHA256SUMS-' + arch + '.txt'),files.map(f => sha(f) + '  ' + path.basename(f) + '\n').join(''));
