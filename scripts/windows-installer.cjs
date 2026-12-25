// Both npm run dist and tag builds arrive here with a compiled desktop app.
// The release workflow publishes only after verification and attestation.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const installer = 'BlueWingConnect-Setup.exe';
const run = (file, ...args) => execFileSync(process.execPath, [path.join(__dirname, file), ...args],
  { cwd: root, windowsHide: true, stdio: 'inherit' });

function checkToolchain() {
  const lock = require('../package-lock.json').packages;
  for (const dep of ['electron', 'electron-builder', 'vite', 'typescript']) {
    const actual = require(path.join(root, 'node_modules', dep, 'package.json')).version;
    assert.equal(actual, lock['node_modules/' + dep].version, dep + ' version mismatch. Run npm ci before packaging.');
  }
}

function buildInstaller(ci, execute = run) {
  const output = ci ? 'release-ci' : 'release';
  if (!ci) execute('preserve-data.js', 'backup');
  try {
    execute('dist-wrapper.js', '--win', 'nsis', '--x64', '--publish', 'never',
      '--config.directories.output=' + output, '--config.npmRebuild=false');
    execute('verify-network-release.cjs', output, installer, ...(ci ? ['--require-notices'] : []));
  } finally {
    if (!ci) execute('preserve-data.js', 'restore');
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.ok(!args.length || (args.length === 1 && args[0] === '--ci'), 'Usage: node scripts/windows-installer.cjs [--ci]');
  checkToolchain();
  buildInstaller(args[0] === '--ci');
}

module.exports = { buildInstaller };
