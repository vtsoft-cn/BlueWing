// Regenerate Windows resource sizes with "node scripts/render-brand.cjs".
// The square optical mark has thicker meridians and a dedicated status node.
const fs=require('node:fs');
const path=require('node:path');

function ico(images) {
  const dir=Buffer.alloc(6+16*images.length);
  dir.writeUInt16LE(1,2);dir.writeUInt16LE(images.length,4);
  let offset=dir.length;
  images.forEach(({size,png},i)=>{
    const at=6+i*16;
    dir[at]=dir[at+1]=size%256;
    dir.writeUInt16LE(1,at+4);dir.writeUInt16LE(32,at+6);
    dir.writeUInt32LE(png.length,at+8);dir.writeUInt32LE(offset,at+12);
    offset+=png.length;
  });
  return Buffer.concat([dir,...images.map(i=>i.png)]);
}

async function raster(svg, resting) {
  const mark=new Image();
  mark.src=svg;
  const folded=new Image();
  folded.src=resting;
  await Promise.all([mark.decode(),folded.decode()]);
  const canvas=document.createElement('canvas');
  const c=canvas.getContext('2d');
  const png=()=>canvas.toDataURL().split(',')[1];
  const output={};
  for(const size of [16,20,24,28,32,40,48,64,96,128,256]){
    canvas.width=canvas.height=size;
    c.drawImage(mark,0,0,size,size);
    output[size]=png();
  }
  canvas.width=canvas.height=384;
  c.drawImage(mark,0,0,384,384);
  output.android=png();
  // The taskbar keeps the full brand. Only the tray bird folds its wings.
  output.compact=output[128];
  canvas.width=canvas.height=128;
  c.drawImage(folded,0,0,128,128);
  output.off=png();
  c.clearRect(0,0,128,128);
  c.drawImage(mark,0,0,128,128);
  c.beginPath();c.arc(107.52,103.68,16.7,0,Math.PI*2);
  c.fillStyle='#0bcf86';c.fill();
  c.lineWidth=4;c.strokeStyle='#f2fffa';c.stroke();
  output.on=png();
  return output;
}
require('./artwork-runner.cjs')(__filename,async({root,run})=>{
  const folder=path.join(root,'src','images');
  const svg=name=>'data:image/svg+xml;base64,'+fs.readFileSync(path.join(folder,name+'.svg')).toString('base64');
  const out=await run('('+raster.toString()+')("'+svg('compact')+'","'+svg('resting')+'")');
  const images=Object.keys(out).filter(Number).map(k=>({size:Number(k),png:Buffer.from(out[k],'base64')}));
  fs.writeFileSync(path.join(folder,'ico/ico.ico'),ico(images));
  fs.writeFileSync(path.join(root,'android/app/src/main/res/drawable-nodpi/bluewing.png'),Buffer.from(out.android,'base64'));
  for(const state of ['compact','on','off']) fs.writeFileSync(path.join(folder,'png',state+'.png'),Buffer.from(out[state],'base64'));
  console.log('Windows icon sizes',images.map(i=>i.size).join(', '));
});
