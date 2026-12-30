// Regenerate after changing the desktop catalog or an illustration.
// Prebuilt textures keep the Android toolchain independent of Node and Electron.
const fs=require('node:fs');
const path=require('node:path');
require('./artwork-runner.cjs')(__filename, async({root,run})=>{
  const js=require('esbuild').buildSync({
    entryPoints:[path.join(__dirname,'android-illustrations.ts')],
    platform:'browser',bundle:true,format:'iife',globalName:'illustrations',
    write:false,loader:{'.webp':'dataurl','.png':'dataurl'},
  }).outputFiles[0].text;
  const dir=path.join(root,'android/app/src/main/assets/scenes');
  fs.mkdirSync(dir,{recursive:true});
  await run(js+';void 0;');
  const catalog=await run('illustrations.mobileCatalog()');
  const files=process.argv.includes('--catalog-only') ? {} : await run('illustrations.draw()');
  for(const [key,bytes] of Object.entries(files)){
    if(!/^[a-z-]+$/.test(key)||!bytes)throw Error('Unexpected texture: '+key);
    fs.writeFileSync(path.join(dir,key+'.webp'),Buffer.from(bytes,'base64'));
  }
  fs.writeFileSync(path.join(dir,'themes.json'),JSON.stringify(catalog,null,2)+'\n');
  console.log(catalog.length+' themes, '+Object.keys(files).length+' textures');
});
