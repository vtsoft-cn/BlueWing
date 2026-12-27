// Keep encoders out of the initial renderer, including management-page login.
export async function drawCode(canvas:HTMLCanvasElement, value:string) {
  const {default:make} = await import('qrcode-generator');
  const matrix = make(0,'M');
  matrix.addData(value,'Byte');
  matrix.make();
  const size = matrix.getModuleCount();
  const scale = 8;
  canvas.width = canvas.height = scale*(size+8);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#070f1e';
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    if(matrix.isDark(y,x)) ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
  }
}

async function decode(image: ImageBitmap | HTMLVideoElement, width:number, height:number, bound:number) {
  const {default:read} = await import('jsqr');
  const scale = Math.min(1,bound / Math.max(width,height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width*scale);
  canvas.height = Math.round(height*scale);
  const ctx = canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const frame = ctx.getImageData(0,0,canvas.width,canvas.height);
  canvas.width = canvas.height = 0;
  return read(frame.data,frame.width,frame.height,{inversionAttempts:'dontInvert'})?.data;
}

export async function readImage(file:File) {
  if (file.size > 12*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type))
    throw Error('请选择不超过 12 MiB 的 PNG、JPG 或 WebP 图片。');
  const image = await createImageBitmap(file).catch(()=>{throw Error('图片读取失败，请重新选择。');});
  try {
    if (image.width*image.height > 32_000_000) throw Error('图片过大，请先裁剪到同步码区域。');
    return await decode(image,image.width,image.height,1500);
  } finally { image.close(); }
}

export async function startScanning(video:HTMLVideoElement, signal:AbortSignal, accept:(text:string)=>void,
  fail:()=>void, arm?:(enabled:boolean)=>Promise<void>) {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('当前环境无法使用摄像头，请从图片识别。');
  const stop = (stream:MediaStream) => {
    stream.getTracks().forEach(track => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
  };
  let stream:MediaStream;
  try {
    await arm?.(true);
    if (signal.aborted) return;
    stream = await navigator.mediaDevices.getUserMedia({ audio:false,video:{
      facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},
    }});
  } catch {
    throw Error('无法打开摄像头，请检查权限或从图片识别。');
  } finally { void arm?.(false).catch(()=>{}); }
  if (signal.aborted) { stop(stream); return; }
  let timer:number;
  signal.addEventListener('abort',()=>{window.clearTimeout(timer);stop(stream);},{once:true});
  stream.getVideoTracks()[0]?.addEventListener('ended',()=>{if (!signal.aborted) fail();},{once:true});
  video.srcObject = stream;
  try { await video.play(); }
  catch { if (!signal.aborted) fail(); return; }
  async function tick() {
    if (signal.aborted) return;
    try {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        const text = await decode(video,video.videoWidth,video.videoHeight,960);
        if (text && !signal.aborted) accept(text);
      }
    } catch { if (!signal.aborted) fail(); return; }
    if (!signal.aborted) timer = window.setTimeout(tick,130);
  }
  void tick();
}
