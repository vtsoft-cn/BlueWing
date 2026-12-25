// The same Canvas engine as the desktop renderer. No application preload,
// persisted settings or network access are needed to produce bundled assets.
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
module.exports = (script, job) => {
  if (!process.versions.electron) {
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require('node:child_process').spawnSync(require('electron'), [script,...process.argv.slice(2)],
      {cwd:root,env,windowsHide:true,stdio:'inherit',timeout:120000});
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  const {app,BrowserWindow}=require('electron');
  const scratch = path.join(root,'temp','artwork-cache');
  fs.mkdirSync(scratch,{recursive:true});
  app.setPath('userData',scratch);
  app.disableHardwareAcceleration();
  app.whenReady().then(async()=>{
    const win = new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,offscreen:true,partition:'assets'}});
    const page = win.webContents;
    page.session.webRequest.onBeforeRequest((req,cb)=>cb({cancel:! /^(about:|data:|blob:)/.test(req.url)}));
    await win.loadURL('about:blank');
    await job({root,run:source=>page.executeJavaScript(source)});
    win.destroy();
    app.exit(0);
  }).catch(e=>{console.error(e);app.exit(1);});
};
