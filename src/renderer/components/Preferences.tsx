import React, { useState } from 'react';
import './preferences.css';

export function Row({ name, help, children }: {name:string; help?:string; children:React.ReactNode}) {
  return <div className="bw-pref-row">
    <div><h4>{name}</h4>{help && <p>{help}</p>}</div>
    {children}
  </div>;
}

export function Toggle({ name, help, checked, update }: {
  name:string; help:string; checked:boolean; update:(value:boolean) => void;
}) {
  return <button type="button" className="bw-pref-row" role="switch" aria-label={name} aria-checked={!!checked}
    onClick={() => update(!checked)}>
    <span><strong>{name}</strong><small>{help}</small></span><i className="bw-switch"/>
  </button>;
}

export function SettingField({ name, value, range, validate, commit }: {
  name:string; value:number|string; range?:[number,number];
  validate?:(text:string)=>string|undefined; commit:(text:string)=>void | Promise<unknown>;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const finish = async () => {
    if (draft === undefined || saving) return;
    const next = draft.trim();
    const invalid = range && (!/^\d+$/.test(next) || Number(next) < range[0] || Number(next) > range[1])
      ? '请输入 ' + range.join(' – ') + ' 之间的整数' : validate?.(next);
    setError(invalid || '');
    if (invalid) return;
    if (next === String(value)) { setDraft(undefined); return; }
    // Keep the typed value visible while the policy preview is open. The
    // committed value (or the previous one on cancel) comes from the parent.
    setSaving(true);
    try {
      await commit(next);
      setDraft(undefined);
    } catch {
      setError('保存失败，请重试');
    } finally { setSaving(false); }
  };
  return <span className="bw-pref-field" data-wide={!range}>
    <input aria-label={name} inputMode={range ? 'numeric' : 'url'} value={draft ?? value ?? ''} aria-invalid={!!error}
      readOnly={saving} aria-busy={saving}
      spellCheck={false} onChange={e=>{setError(''); setDraft(e.target.value);}} onBlur={finish}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing || saving) return;
        if (e.key==='Enter') {e.preventDefault(); e.currentTarget.blur();}
        if (e.key==='Escape') {e.preventDefault(); setDraft(undefined); setError('');}
      }}/>
    {error && <small role="alert">{error}</small>}
  </span>;
}
