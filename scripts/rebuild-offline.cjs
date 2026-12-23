// Included in go-dependency-sources.zip. Extract next to both *-core-sources.zip files.
// Run on Windows x64 with Node 24 and Go 1.26.12. No module or toolchain downloads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');

function hash(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function rebuild(dir, archives, go, scratch) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'go-sources.json')));
  const env = {
    ...process.env, GOENV: 'off', GOFLAGS: '', GOTOOLCHAIN: 'local', GOWORK: 'off',
    GOPATH: path.join(scratch, 'gp'), GOCACHE: path.join(scratch, 'gc'),
    GOMODCACHE: path.join(scratch, 'gm'), GOPROXY: pathToFileURL(path.join(dir, 'proxy')).href,
    GOPRIVATE: '', GONOPROXY: 'none', GOVCS: '*:off', GOSUMDB: 'off',
    GOOS: 'windows', GOARCH: 'amd64', GOAMD64: 'v1',
  };
  // go build still checks every downloaded module against the archived go.sum.
  const options = {env, windowsHide: true, encoding: 'utf8'};
  assert.equal(execFileSync(go, ['env','GOVERSION'], options).trim(), manifest.toolchain);
  for (const core of manifest.cores) {
    const archive = path.join(archives, core.name + '-core-sources.zip');
    assert.equal(hash(archive), core.sourceArchiveSha256, 'Core source archive mismatch: ' + core.name);
    execFileSync('tar.exe', ['-xf', archive, '-C', scratch], options);
    const output = path.join(scratch, core.name + '.exe');
    const args = ['build', '-mod=readonly', '-modcacherw', '-buildvcs=false', '-trimpath'];
    if (core.tags) args.push('-tags=' + core.tags);
    args.push('-ldflags=' + core.ldflags, '-o', output, core.target);
    execFileSync(go, args, {...options, stdio: 'inherit', cwd: path.join(scratch, 'native', core.name),
      env: {...env, CGO_ENABLED: core.cgo}});
    assert.equal(hash(output), core.sha256, 'Offline rebuild differs: ' + core.name);
    console.log('Identical offline rebuild:', core.name, core.sha256);
  }
}

if (require.main === module) {
  const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-rebuild-'));
  try {
    rebuild(__dirname, path.resolve(process.argv[2] || __dirname), process.env.GO_BINARY || 'go', scratch);
  } finally { fs.rmSync(scratch, {recursive:true, force:true, maxRetries:3}); }
}

module.exports = {rebuild, hash};
