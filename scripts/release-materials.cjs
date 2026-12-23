const fs = require('node:fs');
const path = require('node:path');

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

function pendingMaterials(materials, root = path.resolve(__dirname, '..')) {
  const pending = [];
  for (const [group, keys] of Object.entries(required)) {
    const items = materials[group] ?? {};
    for (const key of new Set([...keys, ...Object.keys(items)])) {
      if (items[key] !== true || !hasEvidence(root, materials.evidence?.[key])) pending.push(key);
    }
  }
  return pending;
}

module.exports = { pendingMaterials };
