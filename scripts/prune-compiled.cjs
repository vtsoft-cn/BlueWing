// tsc leaves JavaScript behind when a source file is moved or deleted.
// Only prune generated Node modules. Vite owns the renderer output.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const dist = path.join(root, 'dist');

function prune(dir) {
  assert.equal(fs.realpathSync(dir), dir, 'Refusing a redirected output directory');
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Unexpected output link: ' + target);
    if (entry.isDirectory()) {
      prune(target);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const name = path.relative(dist, target);
      const source = path.join(root, 'src', name.slice(0, -3) + '.ts');
      if (fs.existsSync(source)) continue;
      assert.equal(fs.realpathSync(target), target);
      fs.unlinkSync(target);
      console.log('Removed stale compiler output: ' + name);
    }
  }
}

for (const area of ['main', 'preload', 'types', 'utils']) {
  assert.ok(fs.statSync(path.join(root, 'src', area)).isDirectory());
  const output = path.join(dist, area);
  if (fs.existsSync(output)) prune(output);
}
