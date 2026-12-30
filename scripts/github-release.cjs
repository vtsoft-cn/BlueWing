const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { review } = require('./release-materials.cjs');

const sha256 = data => createHash('sha256').update(data).digest('hex');

function versionFromTag(tag) {
  const match = /^v(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:-(?:alpha|beta|rc)\.[1-9]\d{0,4})?$/.exec(tag);
  assert.ok(match && match.slice(1).every(n => Number(n) <= 65535),
    'Expected v1.2.3 or v1.2.3-rc.1 (alpha, beta and rc supported)');
  return tag.slice(1);
}

function sourceFiles(version) {
  return {
    [`BlueWing-${version}-source.zip`]: 'release-public-source/BlueWing-source.zip',
    'vpn-core-sources.zip': 'bin/vpn-core-sources.zip',
    'routing-core-sources.zip': 'bin/routing-core-sources.zip',
    'go-dependency-sources.zip': 'release-evidence/go-dependency-sources.zip',
    'android-go-sources.zip': 'release-evidence/android-go-sources.zip',
    'third-party-sources.zip': 'release-evidence/third-party-sources.zip',
    'component-evidence.json': 'release-evidence/component-evidence.json',
    'inventory.json': 'LICENSES/inventory.json',
    'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md',
  };
}

const linuxArchs = ['x64', 'arm64'];
function linuxNames(version, arch) {
  const base = 'BlueWing-' + version + '-Linux-';
  return [base+'Web-'+arch+'.tar.gz', base+'Desktop-'+arch+'.tar.gz', base+'Desktop-'+arch+'.deb'];
}

// The Linux matrix writes one manifest per architecture. Do not trust
// filenames in the download or use them as paths to the release directory.
function verifyLinux(version, dir='release-linux') {
  versionFromTag('v' + version);
  const expected = [];
  for (const arch of linuxArchs) {
    const files = linuxNames(version,arch);
    const manifest = 'SHA256SUMS-' + arch + '.txt';
    for (const name of [...files,manifest]) {
      const info=fs.lstatSync(path.join(dir,name));
      assert.ok(info.isFile() && info.size>0,'Invalid Linux release input: '+name);
      expected.push(name);
    }
    assert.equal(fs.readFileSync(path.join(dir,manifest),'utf8'),checksums(dir,files),
      'Linux package digest mismatch: '+arch);
  }
  assert.deepEqual(fs.readdirSync(dir).sort(),expected.sort(),'Unexpected Linux release files');
}

function binaryFiles(version) {
  return {
    [`BlueWing-${version}-Setup.exe`]: 'release-ci/BlueWingConnect-Setup.exe',
    [`BlueWing-${version}-Android.apk`]: 'release-ci/BlueWing-Android.apk',
    ...Object.fromEntries(linuxArchs.flatMap(arch=>linuxNames(version,arch))
      .map(name=>[name,'release-linux/'+name])),
  };
}

function filesFor(version) {
  return {...binaryFiles(version),...sourceFiles(version)};
}

function checksums(dir, names) {
  return names.map(name => sha256(fs.readFileSync(path.join(dir, name))) + '  ' + name + '\n').join('');
}

function prepare(tag, sha) {
  const version = versionFromTag(tag);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(require('../package.json').version, version);
  verifyLinux(version);
  fs.mkdirSync('release-assets');
  const files = filesFor(version);
  for (const [name, from] of Object.entries(files)) {
    const file = path.join('release-assets', name);
    assert.ok(fs.statSync(from).size > 0, from);
    fs.copyFileSync(from, file);
  }
  fs.writeFileSync('release-assets/SHA256SUMS.txt', checksums('release-assets', Object.keys(files)));
}

// Keep the exact subjects covered by the attestation, including their original names.
// Publish the installers and archives, combined sources and an outer checksum list.
function compactAssets(tag, dir, out, installer) {
  const version = versionFromTag(tag);
  installer ??= `BlueWing-${version}-Setup.exe`;
  assert.match(installer, /^[A-Za-z0-9][A-Za-z0-9_.-]*-Setup\.exe$/);
  const binaries = Object.keys(binaryFiles(version));
  binaries[0] = installer;
  const sources = Object.keys(sourceFiles(version));
  const manifest = 'SHA256SUMS.txt';
  const proof = 'provenance.jsonl';
  assert.equal(fs.readFileSync(path.join(dir, manifest), 'utf8'), checksums(dir, [...binaries, ...sources]),
    'Attested release files changed');
  assert.ok(fs.statSync(path.join(dir, proof)).size > 0, 'Missing GitHub build provenance');
  fs.mkdirSync(out);
  const archive = `BlueWing-${version}-Sources.zip`;
  const zip = path.resolve(out, archive);
  const members = [...sources, manifest, proof];
  execFileSync('tar.exe', ['-a', '-cf', zip, '-C', dir, ...members], {windowsHide: true});
  const entries = execFileSync('tar.exe', ['-tf', zip], {windowsHide: true, encoding: 'utf8'});
  assert.deepEqual(entries.trim().split(/\r?\n/).sort(), members.sort(), 'Incomplete source archive');
  for (const file of binaries) fs.copyFileSync(path.join(dir, file), path.join(out, file));
  const downloads = [...binaries, archive];
  fs.writeFileSync(path.join(out, manifest), checksums(out, downloads));
  return [...downloads, manifest];
}

const categories = { 版本亮点: '🌟', 新增: '✨', 优化: '🚀', 修复: '🔧', 移除: '🗑️' };

function versionNotes(tag) {
  versionFromTag(tag);
  const file = path.join(__dirname, '..', 'docs', 'versions', tag + '.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function notesFromCommits(commits) {
  const groups = {};
  const types = {feat: '新增', perf: '优化', refactor: '优化', fix: '修复', remove: '移除'};
  for (const {commit} of commits) {
    const title = commit.message.split(/\r?\n/, 1)[0].trim();
    const match = /^(feat|perf|refactor|fix|remove)(?:\([^)]+\))?!?:\s*(.+)$/i.exec(title);
    if (!match) continue;
    const text = match[2].trim().replace(/\s+\(#\d+\)$/, '');
    if (!text || text.length > 80 || /https?:|www\.|[@#<>`\[\]]/i.test(text)) continue;
    const key = /^(?:移除|删除|remove\b|retire\b)/i.test(text) ? '移除' : types[match[1].toLowerCase()];
    const items = groups[key] ??= [];
    if (items.length < 4 && !items.includes(text)) items.push(text);
  }
  return groups;
}

function releaseBody(notes = {}) {
  const sections = [];
  for (const [name, emoji] of Object.entries(categories)) {
    const items = notes[name] ?? [];
    assert.ok(Array.isArray(items) && items.every(item => typeof item === 'string' && item.trim() &&
      !/[\r\n]|https?:|www\.|\]\(/i.test(item)), 'Expected short, link-free notes for ' + name);
    if (items.length) sections.push(`**${emoji} ${name}**\n\n` + items.map(item => '- ' + item.trim()).join('\n'));
  }
  return sections.join('\n\n');
}

// Publishing is a separate last operation. Failed uploads leave only a draft.
async function createRelease({ api, find, repo, tag, sha, pending, assets, read, notes }) {
  const version = versionFromTag(tag);
  const prerelease = version.includes('-');
  const marker = `<!-- bluewing-release:${sha} -->`;
  const checkTag = async () => {
    const { data } = await api.getCommit({ ...repo, ref: 'refs/tags/' + tag });
    assert.equal(data.sha, sha, 'Release tag no longer points at the tested commit');
  };
  await checkTag();
  const current = await find(tag);
  // A recreated tag may still have a live release. Stage its replacement
  // separately and leave promotion to the maintainer after verification.
  const reissue = current?.draft === false && current.immutable === false &&
    /^[0-9a-f]{40}$/.test(current.target_commitish) && current.target_commitish !== sha;
  const draftTag = reissue ? `staging-${tag}-${sha.slice(0, 12)}` : tag;
  const existing = reissue ? await find(draftTag) : current;
  if (existing) {
    assert.ok(existing.draft && existing.target_commitish === sha && existing.body?.includes(marker),
      'Refusing to overwrite an existing publication or unrelated draft');
  }
  const releaseNotes = notes ?? versionNotes(tag) ?? {};
  // Opt in per tag. Keep the CI installer and its attestation in the draft
  // for comparison. Never publish it in place of the maintainer's build.
  const localWindows = releaseNotes.windowsInstaller === 'local';
  assert.ok(releaseNotes.windowsInstaller === undefined || localWindows, 'Unknown Windows installer source');
  const body = releaseBody(releaseNotes);
  const draftBody = [
    marker,
    pending.length ? '**待审核，请勿公开发布。**\n\n缺少材料\n\n' + pending.map(k => '- `' + k + '`').join('\n') : '',
    localWindows ? '**等待本机 Windows 安装包。** 请核对包内文件，替换安装包和 SHA256SUMS.txt 后再发布。' : '',
    body,
  ].filter(Boolean).join('\n\n');
  const draft = existing || (await api.createRelease({
    ...repo, tag_name: draftTag, target_commitish: sha, name: draftTag, body: draftBody, draft: true, prerelease,
  })).data;
  const ref = { ...repo, release_id: draft.id };
  const previous = draft.assets || [];
  assert.ok(previous.every(a => assets.includes(a.name)), 'Unexpected draft attachment, review it manually');
  for (const name of assets) {
    const data = read(name);
    const digest = 'sha256:' + sha256(data);
    const old = previous.find(a => a.name === name);
    if (old?.state === 'uploaded' && old.digest === digest) continue;
    if (old) await api.deleteReleaseAsset({ ...repo, asset_id: old.id });
    const response = await api.uploadReleaseAsset({ ...ref, name, data,
      headers: { 'content-type': 'application/octet-stream', 'content-length': data.length } });
    assert.equal(response.data.state, 'uploaded', name);
    assert.equal(response.data.digest, digest, name);
  }
  await checkTag();
  if (pending.length || reissue || localWindows) return draft;
  return (await api.updateRelease({ ...ref, draft: false, prerelease, body, name: tag })).data;
}

async function upload({ github, context, core }) {
  const tag = process.env.GITHUB_REF_NAME;
  const sha = context.sha;
  versionFromTag(tag);
  const materials = require('../docs/publishing/materials.json');
  const current = review(materials,true);
  const prior = JSON.parse(process.env.RELEASE_PENDING);
  assert.ok(Array.isArray(prior));
  assert.equal(process.env.RELEASE_READY,String(prior.length === 0));
  const pending = [...new Set([...prior,...current.pending])];
  const proof = process.env.ATTESTATION_BUNDLE;
  assert.ok(proof && fs.statSync(proof).size > 0, 'Missing GitHub build provenance');
  fs.copyFileSync(proof, 'release-assets/provenance.jsonl');
  const assets = compactAssets(tag, 'release-assets', 'release-downloads');
  const api = github.rest.repos;
  const repo = context.repo;
  const releases = await github.paginate(api.listReleases, { ...repo, per_page: 100 });
  let notes = versionNotes(tag);
  if (!notes) {
    const previous = releases.filter(r => !r.draft && !r.prerelease && r.tag_name !== tag)
      .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
    if (previous) {
      try {
        const {data} = await api.compareCommitsWithBasehead({...repo, basehead: previous.tag_name + '...' + sha});
        if (data.status === 'ahead') notes = notesFromCommits(data.commits);
      } catch {
        core.warning('Could not load changes for release notes');
      }
    }
  }
  const release = await createRelease({
    api, repo, tag, sha, pending, notes,
    find: async tag => releases.find(r => r.tag_name === tag),
    assets,
    read: name => fs.readFileSync(path.join('release-downloads', name)),
  });
  const status = release.draft
    ? release.tag_name === tag ? 'Release 草稿' : '同版本重建草稿，原发布未变更'
    : release.prerelease ? '预发布' : '正式发布';
  core.notice(`${status} · ${release.html_url}`);
  await core.summary.addLink(status, release.html_url).write();
}

if (require.main === module) {
  const tag = process.env.GITHUB_REF_NAME;
  if (process.argv[2] === 'version') console.log(versionFromTag(tag));
  else if (process.argv[2] === 'verify-linux') {
    const version = process.env.GITHUB_REF_TYPE === 'tag' ? versionFromTag(tag) : require('../package.json').version;
    verifyLinux(version);
    console.log('Verified Linux x64 and arm64 packages for '+version);
  }
  else if (process.argv[2] === 'prepare') prepare(tag, process.env.GITHUB_SHA);
  else throw new Error('Use version, verify-linux or prepare');
}

module.exports = { versionFromTag, filesFor, verifyLinux, compactAssets, releaseBody, versionNotes, notesFromCommits, createRelease, upload };
