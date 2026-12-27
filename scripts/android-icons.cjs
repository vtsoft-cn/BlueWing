// Convert our selected Lucide line icons into Android VectorDrawables.
// Run with node scripts/android-icons.cjs after updating lucide-react.
const fs=require('node:fs');
const path=require('node:path');
const {buildSync}=require('esbuild');
const root=path.resolve(__dirname,'..');
const main=path.join(root,'android/app/src/main');
const names=`house server building-2 settings activity chevron-right chevron-down arrow-left
 arrow-up arrow-down x check plus clock-3 refresh-cw clipboard-paste folder-open rss
 lock-keyhole circle-alert ellipsis search pencil trash-2 star copy eye eye-off file-text
 file-down palette gauge layers app-window zap key-round info route qr-code scan-line camera images`.trim().split(/\s+/);
const shapes={
  path:({d})=>d,
  line:({x1,y1,x2,y2})=>'M'+x1+' '+y1+'L'+x2+' '+y2,
  polyline:({points})=>'M'+points,
  polygon:({points})=>'M'+points+'Z',
  circle:({cx,cy,r})=>shapes.ellipse({cx,cy,rx:r,ry:r}),
  ellipse:({cx,cy,rx,ry})=>'M'+(+cx-rx)+' '+cy+'a'+rx+' '+ry+' 0 1 1 '+(2*rx)+' 0a'+rx+' '+ry+' 0 1 1 '+(-2*rx)+' 0Z',
  rect:({x=0,y=0,width,height,rx=0,ry=rx})=>{
    const x2=+x+Number(width), y2=+y+Number(height);
    return 'M'+(+x+Number(rx))+' '+y+'H'+(x2-rx)+'Q'+x2+' '+y+' '+x2+' '+(+y+Number(ry))+'V'+(y2-ry)+'Q'+x2+' '+y2+' '+(x2-rx)+' '+y2+
      'H'+(+x+Number(rx))+'Q'+x+' '+y2+' '+x+' '+(y2-ry)+'V'+(+y+Number(ry))+'Q'+x+' '+y+' '+(+x+Number(rx))+' '+y+'Z';
  },
};
fs.mkdirSync(path.join(main,'assets'),{recursive:true});
fs.copyFileSync(path.join(root,'node_modules/lucide-react/LICENSE'),path.join(main,'assets','Lucide-LICENSE.txt'));
for(const name of names) {
  const input=path.join(root,'node_modules/lucide-react/dist/esm/icons',name+'.js');
  const bundle=buildSync({entryPoints:[input],bundle:true,platform:'node',write:false,external:['react']});
  const mod={exports:{}};
  new Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,require);
  const nodes=mod.exports.default.render({}).props.iconNode;
  const lines=nodes.map(([tag,attrs])=>{
    if(!shapes[tag])throw new Error(name+' '+tag);
    const d=shapes[tag](attrs);
    if(!/^[Mm][0-9eEa-zA-Z., -]+$/.test(d)||/NaN|undefined/.test(d))throw Error(name+' '+d);
    return '    <path android:pathData="'+d+'" android:fillColor="@android:color/transparent" android:strokeColor="#FF000000" android:strokeWidth="1.85" android:strokeLineCap="round" android:strokeLineJoin="round" />';
  });
  const xml=['<!-- Lucide. See assets/Lucide-LICENSE.txt -->',
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">',
    ...lines,'</vector>',''].join('\n');
  fs.writeFileSync(path.join(main,'res/drawable/ic_'+name.replaceAll('-','_')+'.xml'),xml);
}
console.log('Built '+names.length+' Android icons.');
