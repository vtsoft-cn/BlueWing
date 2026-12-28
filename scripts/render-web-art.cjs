// Network delivery variant of the original local illustration. Regenerate only
// when the source changes. Web servers and CI do not need a graphics toolchain.
const fs = require('node:fs');
const path = require('node:path');
require('./artwork-runner.cjs')(__filename, async ({root,run}) => {
  const png = fs.readFileSync(path.join(root,'src/renderer/appearance/desktop-art/listener.png'));
  const encoded = await run(`(async () => {
    const img = new Image();
    img.src = 'data:image/png;base64,${png.toString('base64')}';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img,0,0);
    return canvas.toDataURL('image/webp',.96);
  })()`);
  if (!encoded.startsWith('data:image/webp;base64,')) throw Error('WebP encoding unavailable');
  const data = Buffer.from(encoded.split(',')[1], 'base64');
  fs.writeFileSync(path.join(root,'src/web/ui/listener.webp'),data);
  console.log('Linux web illustration: %d → %d bytes',png.length,data.length);
});
