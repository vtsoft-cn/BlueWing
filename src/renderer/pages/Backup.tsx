import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, ChevronDown, Cloud, HardDrive, History, RotateCcw } from 'lucide-react';
import { ModalCloseX, ModalShell } from '../components/ModalShell';
import { Portal } from '../components/Portal';
import { QuickImport } from '../components/QuickImport';
import { Segment } from '../components/Segment';
import type { TransferReview, TransferTarget } from '../../types';
import { confirmDialog } from '../components/ConfirmDialog';
import { BackupUnlockDialog } from './BackupUnlockDialog';
import { backupProtection, MAX_BACKUP_FILE_BYTES, validBackupPassphrase } from '../../utils/backupFormat';
import type { AppSettings, BackupCategories, BackupPreviewResult, WebDAVConfig } from '../../types';

type FileInfo = { name: string; content: string };
type Restore = { file: FileInfo; preview?: BackupPreviewResult; passphrase?: string };
type Props = {
  settings: AppSettings;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<boolean>;
  onRefreshAllData: () => void;
};

export function Backup({ settings, onUpdateSettings, onRefreshAllData }: Props) {
  const api = window.electronAPI.backup;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [snapshot, setSnapshot] = useState<number>();
  const [restore, setRestore] = useState<Restore>();
  const [selected, select] = useState<BackupCategories>({ profiles: true, rules: true, settings: true });
  const [replace, setReplace] = useState(false);
  const [transfer, setTransfer] = useState<TransferReview>();
  async function inspect(target:TransferTarget) {
    reset(); setBusy(true);
    try { setTransfer(await api.reviewTransfer(target)); }
    catch { setProblem('检查失败，请检查配置是否完整。'); }
    finally { setBusy(false); }
  }

  async function checkSnapshot() {
    try { setSnapshot((await api.getLatestLocalBackupInfo()).timestamp); } catch { /* Optional local copy. */ }
  }
  useEffect(() => { void checkSnapshot(); }, []);
  function reset() { setProblem(''); setNotice(''); }
  function close() { if (!busy) { setRestore(undefined); reset(); } }

  async function save(kind: 'local' | 'transfer') {
    reset();
    setBusy(true);
    try {
      if (await api.saveFile(kind, transfer?.target, transfer?.revision)) {
        setTransfer(undefined);
        setNotice(kind === 'local' ? '本机备份已保存。' : '配置已保存，在另一台设备导入后请删除文件。');
      }
    }
    catch { setTransfer(undefined); setProblem(kind === 'local' ? '保存失败，请检查系统凭据存储和目录权限。' : '配置已变化或文件无法写入，请重新检查后导出。'); }
    finally { setBusy(false); }
  }

  async function preview(file: FileInfo, passphrase?: string): Promise<string | undefined> {
    try {
      const result: BackupPreviewResult = await api.previewImport(file.content, undefined, passphrase);
      if (!result.valid || !Object.values(result.categories).some(Boolean)) return '文件中没有可恢复的配置。';
      select({ ...result.categories });
      setReplace(false);
      setRestore({ file, passphrase, preview: result });
    } catch {
      if (passphrase) return '口令不正确或文件已损坏，请核对原口令后重试。';
      return backupProtection(file.content) === 'local' ? '请在导出这份备份的原设备与账户下恢复。' : '无法读取备份，请检查文件格式和内容。';
    }
  }

  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const selectedFile = input.files?.[0];
    input.value = '';
    if (!selectedFile || busy) return;
    reset();
    if (!selectedFile.size || selectedFile.size > MAX_BACKUP_FILE_BYTES) { setProblem('备份为空或超过 46 MiB。'); return; }
    setBusy(true);
    try {
      const file = { name: selectedFile.name, content: (await selectedFile.text()).trim() };
      if (backupProtection(file.content) === 'portable') setRestore({ file });
      else setProblem(await preview(file) || '');
    } catch { setProblem('读取文件失败。'); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!restore?.preview || busy) return;
    reset();
    setBusy(true);
    try {
      const result = await api.importWithTransaction(restore.file.content, selected, replace ? 'replace' : 'merge', restore.passphrase);
      if (!result?.success) throw Error();
      setNotice(result.runtimeApplied === false ? '数据已保存，运行配置未生效，请重新连接。' : '备份数据导入成功。');
      setRestore(undefined);
      onRefreshAllData();
    } catch { setProblem('导入失败，请检查文件内容和存储权限。'); }
    finally { setBusy(false); }
  }

  async function localCopy(recover: boolean) {
    if (recover && !await confirmDialog({ title: '恢复本机快照', danger: true,
      message: '将用最近一次快照替换对应配置。如果快照含企业 VPN 配置，会先断开企业接入。', confirmText: '恢复快照' })) return;
    reset(); setBusy(true);
    try {
      const result = await (recover ? api.restoreLocalBackup() : api.createLocalBackup());
      if (!result?.success) throw Error();
      if (recover) onRefreshAllData();
      await checkSnapshot();
      setNotice(recover ? (result.runtimeApplied === false ? '快照已恢复，运行配置未生效，请重新连接。' : '快照已恢复。') : '本机快照已更新。');
    } catch { setProblem('操作失败，请检查本机快照和目录权限。'); }
    finally { setBusy(false); }
  }

  const counts = restore?.preview?.counts;
  const fields: [keyof BackupCategories, string, number][] = counts ? [
    ['profiles','节点和订阅',counts.nodes.total + counts.groups.total],
    ['corporateVpn','企业 VPN', counts.corporateVpn?.total || 0],
    ['rules','路由和应用分流',counts.rules.total + counts.appRules.total],
    ['settings','设置和 DNS',counts.settings.total],
  ] : [];
  return <div className="bw-backups">
    <QuickImport/>
    {(problem || notice) && !restore && <div role="status" className={problem ? 'error' : ''}>{problem || notice}</div>}
    <section className="bw-card">
      <div className="bw-backup-action"><ArrowRightLeft/><div>
        <h3>传到其他设备</h3><p>按目标设备检查节点、订阅和主备配对，再导出兼容的配置。</p></div>
        <button className="bw-button" disabled={busy} onClick={() => inspect('desktop')}>导出配置</button>
      </div>
      <div className="bw-backup-action"><HardDrive/><div>
        <h3>备份到本机</h3><p>保存节点、订阅、VPN 配置、规则和偏好。当前系统账户自动解锁，企业 VPN 密码和会话除外。</p></div>
        <button className="bw-button" disabled={busy} onClick={() => save('local')}>保存备份</button>
      </div>
    </section>
    <details className="bw-card" data-restore>
      <summary><RotateCcw/><span>高级选项 · 恢复与快照</span><ChevronDown size={16}/></summary>
      <div className="bw-backup-action"><div>
        <h3>选择性恢复</h3><p>先预览，再选择需要合并或替换的内容。支持恢复设置和 DNS。</p></div>
        <label className="bw-button cursor-pointer" tabIndex={0} onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.querySelector('input')?.click(); }
        }}>选择备份文件<input hidden type="file" disabled={busy} data-restore-file accept=".bluewingbackup,.json" onChange={choose}/></label>
      </div>
      <div className="bw-backup-action"><History/><div><h3>本机快照</h3>
        <p>{snapshot ? '保存于 ' + new Date(snapshot).toLocaleString() : '在修改配置前保存一份，随时恢复。'}</p></div>
        <button className="bw-button" disabled={busy} onClick={() => localCopy(false)}>{snapshot ? '更新快照' : '创建快照'}</button>
        {snapshot && <button className="bw-button" disabled={busy} onClick={() => localCopy(true)}>恢复</button>}
      </div>
    </details>
    <CloudCopy settings={settings} onUpdateSettings={onUpdateSettings} onRefreshAllData={onRefreshAllData}/>
    {transfer && <Portal><ModalShell busy={busy} overlayClassName="bg-slate-950/45" onClose={() => setTransfer(undefined)}>{dismiss => (
      <div className="bw-card bw-restore" role="dialog" aria-modal="true" aria-label="换机检查">
        <h3>换机检查<ModalCloseX onClick={dismiss}/></h3>
        <Segment value={transfer.target} aria-label="目标设备">
          {(['desktop','android','web'] as const).map((target,i) => <button key={target} disabled={busy}
            aria-pressed={target === transfer.target} onClick={() => inspect(target)}>
            {['桌面端','Android','Linux 网页端'][i]}</button>)}
        </Segment>
        <strong>可导出 {transfer.nodes} 个节点 · {transfer.groups} 个订阅 · {transfer.pairs} 组主备</strong>
        {!!transfer.unsupported.length && <details><summary>{transfer.unsupported.length} 个节点不兼容或缺少凭据</summary>
          <div className="bw-import-diff">{transfer.unsupported.map((s,i) => <p key={i}>{s}</p>)}</div></details>}
        {transfer.notes.map(s => <p key={s}>{s}</p>)}
        {transfer.problem ? <p className="error" role="alert">{transfer.problem}</p> :
          <p>文件含明文节点密钥{transfer.groups ? '和订阅地址' : ''}。请只传到自己的设备，导入后删除。不包含企业 VPN 和系统设置。</p>}
        <div className="bw-import-actions"><button className="bw-button" disabled={busy} onClick={dismiss}>取消</button>
          <button className="bw-primary" disabled={busy || !!transfer.problem} onClick={() => save('transfer')}>确认导出</button></div>
      </div>
    )}</ModalShell></Portal>}
    {restore && !restore.preview && <BackupUnlockDialog filename={restore.file.name} onCancel={close} onUnlock={p => preview(restore.file, p)}/>}
    {restore?.preview && <Portal><ModalShell busy={busy} overlayClassName="bg-slate-950/45" onClose={close}>{dismiss => (
      <div className="bw-card bw-restore" role="dialog" aria-modal="true" aria-label="预览并确认导入">
        <h3>预览并确认导入<ModalCloseX onClick={dismiss}/></h3>
        <p className="truncate">{restore.file.name}</p>
        {fields.map(([key, label, count]) => restore.preview?.categories[key] && <label key={key}>
          <input type="checkbox" checked={!!selected[key]} onChange={e => select({ ...selected, [key]: e.target.checked })}/>
          {label}{count > 0 && ' · ' + count + ' 项'}</label>)}
        {restore.preview?.warnings.map((w, i) => <p key={i}>{w}</p>)}
        <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)}/>替换所选分类的本机配置</label>
        <p>{replace ? '未包含在备份中的同类项目可能被删除。' : '相同订阅和节点会合并，其余内容会保留。'}
          {selected.corporateVpn && counts?.corporateVpn?.total ? '恢复企业 VPN 配置前会断开已有接入。' :
            '保留企业 VPN 会话。更改正在使用的线路可能中断传输。'}</p>
        {problem && <p role="alert" className="error">{problem}</p>}
        <div className="bw-import-actions"><button className="bw-button" disabled={busy} onClick={dismiss}>取消</button>
          <button className="bw-primary" disabled={busy || !Object.values(selected).some(Boolean)} onClick={apply}>
            {busy ? '导入中…' : '确认导入并应用'}</button></div>
      </div>
    )}</ModalShell></Portal>}
  </div>;
}

function CloudCopy({ settings, onUpdateSettings, onRefreshAllData }: Props) {
  const [data, change] = useState<WebDAVConfig>(settings.webdav);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { change(settings.webdav); }, [settings.webdav]);
  async function sync(action: 'save' | 'test' | 'backup' | 'restore') {
    if (!data?.serverUrl) { setMessage('请填写 WebDAV 地址。'); return; }
    if (action !== 'test' && !validBackupPassphrase(data.backupPassphrase || '')) {
      setMessage('云备份需要 12～1024 位独立口令。'); return;
    }
    if (action === 'restore' && !await confirmDialog({ title:'恢复云备份', message:'合并云端的节点、订阅、分流和设置。保留企业 VPN 会话，更改运行中的线路可能中断传输。', danger:true })) return;
    setBusy(true); setMessage('');
    try {
      if (action === 'test') {
        const r = await window.electronAPI.webdav.test(data);
        setMessage(r.success ? 'WebDAV 连接正常。' : '无法访问 WebDAV，请检查地址和账户。');
        return;
      }
      if (!await onUpdateSettings({ webdav: data })) throw Error();
      if (action === 'save') { setMessage('云备份设置已保存。'); return; }
      if (!await window.electronAPI.webdav[action]()) throw Error();
      if (action === 'restore') onRefreshAllData();
      setMessage(action === 'backup' ? '已备份到云端。' : '已恢复云备份。');
    } catch { setMessage('操作失败，请检查云端地址、账户、口令和网络。'); }
    finally { setBusy(false); }
  }
  return <details className="bw-card">
    <summary><Cloud/><span>WebDAV 云备份</span><ChevronDown size={16}/></summary>
    <div className="bw-cloud-controls">
      {([['serverUrl','服务器地址'],['remotePath','远端目录'],['username','用户名'],['password','登录密码'],['backupPassphrase','云备份独立口令']] as const)
        .map(([key, label]) => <label key={key}>{label}<input type={['password','backupPassphrase'].includes(key) ? 'password' : 'text'}
          value={data?.[key] ?? ''} autoComplete="off" onChange={e => change({ ...data, [key]:e.target.value })}/></label>)}
      <label className="check"><input type="checkbox" checked={!!data?.autoSync}
        onChange={e => change({ ...data, autoSync:e.target.checked })}/> 自动同步</label>
      {([['test','测试连接'],['save','保存'],['restore','恢复云备份'],['backup','立即备份']] as const)
        .map(([action,label]) => <button key={action} className={action === 'backup' ? 'bw-primary' : 'bw-button'}
          disabled={busy} onClick={() => sync(action)}>{label}</button>)}
      <p role="status">{message}</p>
    </div>
  </details>;
}
