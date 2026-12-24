import React, { useState, useEffect } from 'react';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { useModalClose } from '../components/ModalShell';
import { KeyRound, Settings2, Check } from 'lucide-react';
import { VpnProfile, VpnProfileType } from '../../types';
import { Portal } from '../components/Portal';
import { Button, FieldLabel, inputCls, Input } from '../components/ui';
import { VpnTargetsFields } from '../components/VpnTargetsFields';

interface VpnProfileEditorModalProps {
  profile?: VpnProfile | null;
  onSave: (profile: VpnProfile) => void;
  onClose: () => void;
}

export const TYPE_GROUPS: {
  id: VpnProfileType;
  label: string;
  hint: string;
}[] = [
  { id: 'wireguard', label: 'WireGuard', hint: '使用密钥和内网网段配置隧道' },
];

export const VpnProfileEditorModal: React.FC<VpnProfileEditorModalProps> = ({ profile, onSave, onClose }) => (
  <Portal>
    <ModalShell overlayClassName="bg-black/60 z-[200]" onClose={onClose}>
      <VpnProfileEditorPanel profile={profile} onSave={onSave} onClose={onClose} />
    </ModalShell>
  </Portal>
);

// 面板必须是 ModalShell 的真实子组件:useModalClose 的 Context 只提供给 children
const VpnProfileEditorPanel: React.FC<VpnProfileEditorModalProps> = ({ profile, onSave, onClose }) => {
  const [formData, setFormData] = useState<Partial<VpnProfile>>({
    type: 'wireguard',
    name: '',
    server: '',
    extraRoutes: [],
  });
  const [extraRoutesText, setExtraRoutesText] = useState('');
  const [customDomainsText, setCustomDomainsText] = useState('');
  const [hostsText, setHostsText] = useState('');
  const [tab, setTab] = useState<'connection' | 'advanced'>('connection');

  useEffect(() => {
    if (profile) {
      setFormData({ ...profile });
      setExtraRoutesText((profile.extraRoutes || []).join('\n'));
      setCustomDomainsText((profile.customDomains || []).join('\n'));
      setHostsText(
        Object.entries(profile.hosts || {})
          .flatMap(([d, ips]) => [d, ...(ips || [])].join(' '))
          .join('\n'),
      );
    }
  }, [profile]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.server || formData.type !== 'wireguard') return;
    const extraRoutes = extraRoutesText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    // 自定义域名:每行一个;自定义网段沿用 extraRoutes 语义(与自动上报合并)
    const customDomains = customDomainsText
      .split(/[\n,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    // 固定域名解析:"域名 IP [IP...]" 每行一条;首词非域名或无合法 IP 的行跳过
    const hosts: Record<string, string[]> = {};
    for (const raw of hostsText.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const parts = raw.split(/[\s,]+/);
      const domain = (parts[0] || '').toLowerCase();
      const ips = parts.slice(1).filter((ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.includes(':'));
      if (domain.includes('.') && ips.length > 0) {
        hosts[domain] = [...(hosts[domain] || []), ...ips.filter((ip) => !hosts[domain]?.includes(ip))];
      }
    }

    const final: VpnProfile = {
      ...(formData as VpnProfile),
      id: profile?.id || `vpn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: formData.name || '',
      server: formData.server || '',
      createdAt: profile?.createdAt || Date.now(),
      extraRoutes,
      customDomains,
      hosts: Object.keys(hosts).length > 0 ? hosts : undefined,
    };
    onSave(final);
    onClose();
  };

  // 经 ModalShell Context 拿收场关闭;直接调 onClose prop 会跳过动画
  const requestClose = useModalClose();
  return (
      <div
        className="vpn-surface vpn-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vpn-engine-editor-title"
      >
          {/* Header */}
          <header className="vpn-editor-header">
            <div className="vpn-heading-icon">
              <KeyRound size={21} />
            </div>
            <div className="flex-1 min-w-0">
              <h2 id="vpn-engine-editor-title">
                {profile?.id ? '编辑 WireGuard' : '添加 WireGuard'}
              </h2>
              <p>填写服务器与账号，保存后从列表连接。</p>
            </div>
            <ModalCloseX onClick={requestClose} />
          </header>

          {/* 分类 tab(与 corporate 编辑器同款结构) */}
          <div className="vpn-editor-tabs" role="tablist" aria-label="接入设置分类">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'connection'}
              onClick={() => setTab('connection')}
            >
              <KeyRound size={16} />
              连接设置
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'advanced'}
              onClick={() => setTab('advanced')}
            >
              <Settings2 size={16} />
              高级选项
            </button>
          </div>

          {/* Form Body(footer 在 body 外:body 有自身 padding,footer 嵌内会双重缩进、灰底条不满宽) */}
          <form onSubmit={handleSubmit} id="vpn-engine-editor-form" className="vpn-editor-body space-y-4">
            <section role="tabpanel" aria-label="连接设置" hidden={tab !== 'connection'} className="space-y-4">
            {/* Basic fields */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <FieldLabel>
                  名称 <span className="text-blue-500">*</span>
                </FieldLabel>
                <Input
                  type="text"
                  required
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="例如: 公司内网 VPN"
                />
              </div>
                <div className="sm:col-span-1">
                  <FieldLabel>
                    服务器 <span className="text-blue-500">*</span>
                  </FieldLabel>
                  <Input
                    type="text"
                    required
                    value={formData.server || ''}
                    onChange={(e) => setFormData({ ...formData, server: e.target.value })}
                    placeholder="vpn.example.com"
                  />
                </div>
            </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>端口</FieldLabel>
                    <input type="number" value={formData.port || 51820} onChange={(e) => setFormData({ ...formData, port: Number(e.target.value) || 51820 })} className={inputCls} />
                  </div>
                  <div>
                    <FieldLabel>本机隧道地址</FieldLabel>
                    <input type="text" value={formData.localAddress || ''} onChange={(e) => setFormData({ ...formData, localAddress: e.target.value })} placeholder="10.7.0.2/32" className={`${inputCls} font-mono`} />
                  </div>
                  <div>
                    <FieldLabel>MTU(可选)</FieldLabel>
                    <input type="number" value={formData.wireguardMtu || ''} onChange={(e) => setFormData({ ...formData, wireguardMtu: Number(e.target.value) || undefined })} placeholder="1420" className={inputCls} />
                  </div>
                  <div>
                    <FieldLabel>私钥(Private Key)</FieldLabel>
                    <input type="password" autoComplete="off" value={formData.privateKey || ''} onChange={(e) => setFormData({ ...formData, privateKey: e.target.value })} placeholder="本机接口私钥" className={`${inputCls} font-mono`} />
                  </div>
                  <div>
                    <FieldLabel>对端公钥(Peer Key)</FieldLabel>
                    <input type="text" value={formData.peerPublicKey || ''} onChange={(e) => setFormData({ ...formData, peerPublicKey: e.target.value })} placeholder="服务器公钥" className={`${inputCls} font-mono`} />
                  </div>
                  <div>
                    <FieldLabel>预共享密钥(可选)</FieldLabel>
                    <input type="password" autoComplete="off" value={formData.presharedKey || ''} onChange={(e) => setFormData({ ...formData, presharedKey: e.target.value })} className={`${inputCls} font-mono`} />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>企业内网 DNS(可选)</FieldLabel>
                    <input type="text" value={formData.corpDns || ''} onChange={(e) => setFormData({ ...formData, corpDns: e.target.value })} placeholder="如 10.7.0.1(内网域名解析经隧道)" className={inputCls} />
                  </div>
                </div>
              </div>
            </section>

            <section role="tabpanel" aria-label="高级选项" hidden={tab !== 'advanced'} className="space-y-4">
            {/* 公司资源:与 corporate 编辑器共用 VpnTargetsFields(域名/网段/固定解析),
                数据面经 VpnSplitConfig 注入(domain_suffix+ip_cidr+predefined DNS) */}
            <div className="vpn-section-heading"><div><h3>公司资源</h3>
              <p>内网网段对应 WireGuard AllowedIPs，至少填写一个网段。</p></div></div>
            <VpnTargetsFields
              domains={customDomainsText}
              onDomains={setCustomDomainsText}
              cidrs={extraRoutesText}
              onCidrs={setExtraRoutesText}
              hosts={hostsText}
              onHosts={setHostsText}
              domainsHint="每行一个公司域名，走此 VPN（包含子域名）"
              cidrsHint="WireGuard AllowedIPs，每行一个网段"
            />
            </section>

            </form>

            {/* Footer Buttons(form 属性绑定提交;与 body 平级;ui.tsx Button=全应用弹窗同款) */}
            <footer className="vpn-editor-footer">
              <Button variant="ghost" onClick={requestClose}>
                取消
              </Button>
              <Button type="submit" form="vpn-engine-editor-form">
                <Check size={16} />
                保存账号
              </Button>
            </footer>
        </div>
  );
};
