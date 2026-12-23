const fs = require('node:fs');
const path = require('node:path');
const { isUtf8 } = require('node:buffer');
const { createHash } = require('node:crypto');

const sha256 = data => createHash('sha256').update(data).digest('hex');

// Git can check out the same source as LF or CRLF. Only normalize text in
// the source tree digest. The executable and archive digests cover raw bytes.
module.exports = function coreSourceHash(base) {
  const files = [];
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (name === '.cache' || name.endsWith('.exe')) continue;
      const file = path.join(dir, name);
      if (fs.statSync(file).isDirectory()) {
        walk(file);
        continue;
      }
      const bytes = fs.readFileSync(file);
      const data = !bytes.includes(0) && isUtf8(bytes)
        ? bytes.toString('utf8').replaceAll('\r\n', '\n')
        : bytes;
      files.push([path.relative(base, file).replaceAll('\\', '/'), sha256(data)]);
    }
  }
  walk(base);
  return { hash: sha256(JSON.stringify(files)), count: files.length };
};
