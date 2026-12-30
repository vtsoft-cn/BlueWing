import type { ButtonHTMLAttributes, CSSProperties } from 'react';
import { Loader2 } from 'lucide-react';
import type { MeasurementProgress } from '../../utils/nodeSpeed';
import { SpeedDial } from './NetworkGlyphs';

type ProbeProps = ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean; waiting?: boolean };

/** Keep focus and the hit area fixed while a network test starts or stops. */
export function ProbeButton({ active, waiting, children, type = 'button', className = '', ...props }: ProbeProps) {
  return <button {...props} type={type} className={`${active ? 'bw-button' : 'bw-primary'} bw-probe ${className}`}>
    {waiting ? <Loader2 size={15} className="animate-spin" aria-hidden="true"/> :
      <svg aria-hidden="true" className={active ? 'lucide lucide-square' : 'lucide lucide-play'}
        width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor"
        strokeWidth="2.3" strokeLinejoin="round">
        <path d={active ? 'M5 5L19 5L19 19L5 19Z' : 'M6 4L19 11.9L19 12.1L6 20Z'}/>
      </svg>}
    {children}
  </button>;
}

export function MeasurementDial({ progress }: { progress?: Pick<MeasurementProgress, 'done' | 'total'> }) {
  return <SpeedDial size={18} className="bw-test-dial" aria-hidden="true" data-animated={!progress}
    style={{ '--dial-angle': progress ? (-160 + 240 * progress.done / progress.total) + 'deg' : '0deg' } as CSSProperties}/>;
}

export function MeasurementCount({ progress }: { progress: MeasurementProgress }) {
  return <span role="progressbar" aria-label="测速进度" aria-valuenow={progress.done}
    aria-valuemin={0} aria-valuemax={progress.total} className="text-xs tabular-nums">
    {progress.done} / {progress.total}
  </span>;
}

export const measurementAction = (progress: MeasurementProgress) =>
  progress.phase === 'stopping' ? '正在停止' : progress.phase === 'saving' ? '保存结果' : '停止测速';
