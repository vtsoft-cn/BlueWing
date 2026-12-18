import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { CredentialSecurity } from '../security/CredentialSecurity';
import { supportsTcpPrimary } from '../../utils/routingPools';
import type { Database } from './Database';
import type { ProxyNode } from '../../types';

// A local deployment may stage a sealed pairing while a corporate session is
// open. Apply it only after single-instance ownership, never during a live reload.
export function applyPendingPairing(db: Database): 'none' | 'applied' | 'pending' {
  const file = path.join(db.getDataDir(), 'pending-protocol-pair.enc');
  if (!fs.existsSync(file)) return 'none';
  try {
    if (db.credentialStatus().mode !== 'normal' || fs.statSync(file).size > 32768) return 'pending';
    const sealed = fs.readFileSync(file, 'utf8');
    if (!sealed.startsWith('enc:dpapi:')) return 'pending';
    const p = JSON.parse(CredentialSecurity.decrypt(sealed));
    const nodes = db.getNodes();
    const primary = nodes.find(n => n.id === p.primaryId);
    if (p.version !== 1 || !primary || primary.credentialsUnavailable || !supportsTcpPrimary(primary) ||
        primary.server !== p.server || primary.port !== p.port || primary.uuid !== p.uuid ||
        !/^[a-f0-9-]{36}$/.test(p.backupId) || typeof p.password !== 'string' || !p.password ||
        typeof p.certificate !== 'string' || !/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*$/.test(p.certificate)) return 'pending';
    const cert = new X509Certificate(p.certificate);
    if (!cert.checkHost(p.server) || Date.parse(cert.validTo) <= Date.now() || Date.parse(cert.validFrom) > Date.now()) return 'pending';
    if (primary.protocolFallbackId !== p.backupId) {
      if (primary.protocolFallbackId || nodes.some(n => n.id === p.backupId)) return 'pending';
      const udp: ProxyNode = {
        id: p.backupId, name: primary.name + ' · UDP', groupId: primary.groupId,
        type: 'hysteria2', server: primary.server, port: primary.port, sni: primary.server,
        password: p.password, tls: true, insecure: false, tlsCertificate: p.certificate,
      };
      db.saveNodes([...nodes.map(n => n === primary
        ? { ...n, protocolFallbackId: udp.id, smuxMode: 'reuse' as const } : n), udp]);
      if (db.credentialStatus().mode !== 'normal') return 'pending';
    }
    fs.unlinkSync(file);
    return 'applied';
  } catch {
    return 'pending';
  }
}
