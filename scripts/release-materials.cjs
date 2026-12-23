const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

// This endpoint is public. Never send the repository write token to check visibility.
function reportingStatus(request = () => execFileSync('curl.exe',[
  '--disable','--fail','--silent','--max-time','15','--retry','1',
  'https://api.github.com/repos/vtsoft-cn/BlueWing/private-vulnerability-reporting',
], {encoding:'utf8',windowsHide:true,timeout:35000})) {
  try {
    const result = JSON.parse(request());
    return typeof result.enabled === 'boolean' ? result.enabled : null;
  } catch { return null; }
}

// Missing checklist entries must block publication just like unchecked ones.
const required = {
  binaryRedistribution: [
    'wintun', 'openvpnAndLibraries', 'openconnectAndLibraries',
    'cronetAndChromium', 'ruleSnapshots', 'coreDependencyCorrespondingSource',
  ],
  releaseOperations: [
    'traditionalVpnGatewayValidation', 'privateSecurityContactConfigured',
    'cleanWindowsValidation', 'artifactSigningOrProvenance',
  ],
};

function hasEvidence(root, value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  if (URL.canParse(value)) return new URL(value).protocol === 'https:';
  const file = path.resolve(root, value);
  return !path.isAbsolute(value) && file.startsWith(root + path.sep)
    && fs.statSync(file, {throwIfNoEntry: false})?.isFile();
}

function pendingMaterials(materials, root = path.resolve(__dirname, '..'), live = {}) {
  const pending = [];
  for (const [group, keys] of Object.entries(required)) {
    const items = materials[group] ?? {};
    for (const key of new Set([...keys, ...Object.keys(items)])) {
      if (key === 'privateSecurityContactConfigured' && live.reporting === true) continue;
      if (key === 'traditionalVpnGatewayValidation' && live.accepted === true) continue;
      if (items[key] !== true || !hasEvidence(root, materials.evidence?.[key])) pending.push(key);
    }
  }
  return pending;
}

function review(materials, online = false) {
  const live = { reporting:online ? reportingStatus() : undefined,
    accepted:require('./vpn-acceptance.cjs').approved() };
  return {pending:pendingMaterials(materials,undefined,live),...live};
}

module.exports = { pendingMaterials, reportingStatus, review };
