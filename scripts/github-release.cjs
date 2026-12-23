const assert = require('node:assert/strict');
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

function filesFor(version, sha) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  return {
    [`BlueWingConnect-${version}-win-x64-${sha.slice(0,7)}-Setup.exe`]: 'release-ci/BlueWingConnect-Setup.exe',
    [`BlueWing-${version}-source.zip`]: 'release-public-source/BlueWing-source.zip',
    'vpn-core-sources.zip': 'bin/vpn-core-sources.zip',
    'routing-core-sources.zip': 'bin/routing-core-sources.zip',
    'go-dependency-sources.zip': 'release-evidence/go-dependency-sources.zip',
    'third-party-sources.zip': 'release-evidence/third-party-sources.zip',
    'component-evidence.json': 'release-evidence/component-evidence.json',
    'inventory.json': 'LICENSES/inventory.json',
    'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md',
  };
}

function prepare(tag, sha) {
  const version = versionFromTag(tag);
  assert.equal(require('../package.json').version, version);
  fs.mkdirSync('release-assets');
  const lines = [];
  for (const [name, from] of Object.entries(filesFor(version, sha))) {
    const file = path.join('release-assets', name);
    assert.ok(fs.statSync(from).size > 0, from);
    fs.copyFileSync(from, file);
    lines.push(`${sha256(fs.readFileSync(file))}  ${name}\n`);
  }
  fs.writeFileSync('release-assets/SHA256SUMS.txt', lines.join(''));
}

// Publishing is a separate last operation. Failed uploads leave only a draft.
async function createRelease({ api, find, repo, tag, sha, pending, assets, read }) {
  const version = versionFromTag(tag);
  const prerelease = version.includes('-');
  const marker = `<!-- bluewing-release:${sha} -->`;
  const title = `BlueWing Connect ${tag}`;
  const checkTag = async () => {
    const { data } = await api.getCommit({ ...repo, ref: 'refs/tags/' + tag });
    assert.equal(data.sha, sha, 'Release tag no longer points at the tested commit');
  };
  await checkTag();
  const existing = await find(tag);
  if (existing) {
    assert.ok(existing.draft && existing.body?.includes(marker),
      'Refusing to overwrite an existing publication or unrelated draft');
  }
  const body = [
    marker,
    pending.length ? '**待审核，请勿公开发布。**\n\n缺少材料\n\n' + pending.map(k => '- `' + k + '`').join('\n') : '',
    'Windows x64 · 下载以 `-Setup.exe` 结尾的安装包。文件校验值见 `SHA256SUMS.txt`。',
    '离线重建请下载两份内核源码和 `go-dependency-sources.zip`。[第三方来源与复核方法](https://github.com/' + repo.owner + '/' + repo.repo + '/blob/' + sha + '/docs/review/component-sources.md)。',
    '该构建附带 GitHub 来源证明。可使用 `gh attestation verify <安装包路径> --repo ' + repo.owner + '/' + repo.repo + '` 核验。',
    `[对应提交](https://github.com/${repo.owner}/${repo.repo}/commit/${sha}) · [发行清单](https://github.com/${repo.owner}/${repo.repo}/blob/${sha}/PUBLIC_RELEASE_CHECKLIST.md)`,
  ].filter(Boolean).join('\n\n');
  const draft = existing || (await api.createRelease({
    ...repo, tag_name: tag, target_commitish: sha, name: title, body, draft: true, prerelease,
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
  if (pending.length) return draft;
  return (await api.updateRelease({ ...ref, draft: false, prerelease, body, name: title })).data;
}

async function upload({ github, context, core }) {
  const tag = process.env.GITHUB_REF_NAME;
  const sha = context.sha;
  const version = versionFromTag(tag);
  const materials = require('../PUBLIC_RELEASE_MATERIALS.json');
  const current = review(materials,true);
  const prior = JSON.parse(process.env.RELEASE_PENDING);
  assert.ok(Array.isArray(prior));
  assert.equal(process.env.RELEASE_READY,String(prior.length === 0));
  const pending = [...new Set([...prior,...current.pending])];
  const files = Object.keys(filesFor(version, sha));
  const checksums = files.map(name => sha256(fs.readFileSync(path.join('release-assets', name))) + '  ' + name + '\n');
  assert.equal(fs.readFileSync('release-assets/SHA256SUMS.txt', 'utf8'), checksums.join(''));
  const proof = process.env.ATTESTATION_BUNDLE;
  assert.ok(proof && fs.statSync(proof).size > 0, 'Missing GitHub build provenance');
  const api = github.rest.repos;
  const repo = context.repo;
  const release = await createRelease({
    api, repo, tag, sha, pending,
    find: async tag => (await github.paginate(api.listReleases, { ...repo, per_page: 100 }))
      .find(r => r.tag_name === tag),
    assets: [...files, 'SHA256SUMS.txt', 'provenance.jsonl'],
    read: name => fs.readFileSync(name === 'provenance.jsonl' ? proof : path.join('release-assets', name)),
  });
  const status = release.draft ? 'Release 草稿' : release.prerelease ? '预发布' : '正式发布';
  core.notice(`${status} · ${release.html_url}`);
  await core.summary.addLink(status, release.html_url).write();
}

if (require.main === module) {
  const tag = process.env.GITHUB_REF_NAME;
  if (process.argv[2] === 'version') console.log(versionFromTag(tag));
  else if (process.argv[2] === 'prepare') prepare(tag, process.env.GITHUB_SHA);
  else throw new Error('Use version or prepare');
}

module.exports = { versionFromTag, filesFor, createRelease, upload };
