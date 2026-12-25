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
  validate?:(text:string)=>string|undefined; commit:(text:string)=>void;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const finish = () => {
    if (draft === undefined) return;
    const next = draft.trim();
    const invalid = range && (!/^\d+$/.test(next) || Number(next) < range[0] || Number(next) > range[1])
      ? '请输入 ' + range.join(' – ') + ' 之间的整数' : validate?.(next);
    setDraft(undefined);
    setError(invalid || '');
    if (!invalid && next !== String(value)) commit(next);
  };
  return <span className="bw-pref-field" data-wide={!range}>
    <input aria-label={name} inputMode={range ? 'numeric' : 'url'} value={draft ?? value ?? ''} aria-invalid={!!error}
      spellCheck={false} onChange={e=>{setError(''); setDraft(e.target.value);}} onBlur={finish}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing) return;
        if (e.key==='Enter') {e.preventDefault(); e.currentTarget.blur();}
        if (e.key==='Escape') {e.preventDefault(); setDraft(undefined); setError('');}
      }}/>
    {error && <small role="alert">{error}</small>}
  </span>;
}
