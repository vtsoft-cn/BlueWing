import { useEffect, useId, useRef, useState } from 'react';
import { Activity, Check, ChevronDown, CircleAlert, CircleStop, Globe2, Layers, Rss } from 'lucide-react';
import './activity.css';

export type ActivityItem = {
  id: 'nodes' | 'website' | 'subscriptions';
  label: string;
  status: string;
  ratio?: number;
  result?: 'finished' | 'stopped' | 'error';
  action: string;
  open: () => void;
  stop?: () => void;
};

// Delay each job independently. Results only linger if this job was visible,
// never when opening the app or navigating away from a past result.
export function useVisibleActivity(item?: ActivityItem) {
  const [visible, show] = useState(false);
  const state = !item ? 'hidden' : item.result ? 'finished' : 'active';
  useEffect(() => {
    if (state === 'hidden') {
      show(false);
      return;
    }
    const enter = state === 'active';
    if (visible === enter) return;
    const timer = window.setTimeout(() => show(enter), enter ? 420 : 2300);
    return () => clearTimeout(timer);
  }, [state, visible]);
  return visible ? item : undefined;
}

const symbols = { nodes: Activity, website: Globe2, subscriptions: Rss };
const results = { finished: Check, error: CircleAlert, stopped: CircleStop };

function ActivityMark({ item }: { item: ActivityItem }) {
  const Icon = item.result ? results[item.result] : symbols[item.id];
  return <span className="bw-job-mark" data-result={item.result} aria-hidden="true">
    {item.ratio !== undefined && <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10.5"/>
      <circle cx="12" cy="12" r="10.5" pathLength="1" strokeDasharray="1" strokeDashoffset={1-item.ratio}/>
    </svg>}
    <Icon size={item.ratio === undefined ? 15 : 12}/>
  </span>;
}

type Props = { items: Array<ActivityItem | undefined>; page: string };

export function ActivityCapsule({ items, page }: Props) {
  const jobs = items.filter((v): v is ActivityItem => !!v);
  const lead = jobs.find(job => !job.result) ?? jobs[0];
  const [expanded, expand] = useState(false);
  const panel = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const present = !!lead;
  useEffect(() => { expand(false); }, [page, present]);
  useEffect(() => {
    if (!expanded) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) expand(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      expand(false);
      button.current?.focus({ preventScroll: true });
    }
    const close = () => expand(false);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', close);
    };
  }, [expanded]);

  if (!present) return null;
  // A single task already has a dedicated detail view. Go there in one
  // action. Only open a chooser when there is an actual choice to make.
  if (jobs.length === 1 && !expanded) {
    const summary = [lead.label, lead.status, lead.action].join('，');
    return <div className="bw-activity bw-single-task no-drag" data-finished={!!lead.result}>
      <button type="button" className="bw-activity-sheet bw-activity-toggle" title={summary} aria-label={summary}
        onClick={lead.open}>
        <ActivityMark item={lead}/><b>{lead.label}</b><span>{lead.status}</span>
      </button>
    </div>;
  }
  const summary = jobs.map(job => [job.label, job.status].join(' ')).join('，');
  return <div className="bw-activity no-drag" ref={root} data-open={expanded} data-many="true" data-finished={jobs.every(job => !!job.result)}>
    <div className="bw-activity-sheet">
      <button ref={button} type="button" className="bw-activity-toggle" title={summary}
        aria-label={(expanded ? '收起任务，' : '展开任务，') + summary}
        aria-expanded={expanded} aria-controls={panel} onClick={() => expand(value => !value)}>
        {expanded ? <><Layers size={14} aria-hidden="true"/><b>后台任务</b><small>{jobs.length}</small></> : <>
          <ActivityMark item={lead}/><b>{lead.label}</b><span>{lead.status}</span>
          {jobs.length > 1 && <small>+{jobs.length - 1}</small>}
        </>}
        <ChevronDown size={13} aria-hidden="true"/>
      </button>
      <div className="bw-activity-panel" id={panel} inert={!expanded} role="group" aria-label="后台任务">
        <div>
          {jobs.map(job => <div className="bw-job" key={job.id}>
            <ActivityMark item={job}/>
            <div><b>{job.label}</b><span>{job.status}</span>
              {job.ratio !== undefined && <progress max="1" value={job.ratio} aria-label={job.label}/>}
            </div>
            {job.stop && <button type="button" aria-label={'停止' + job.label} onClick={job.stop}>停止</button>}
            <button type="button" onClick={() => { expand(false); job.open(); }}>{job.action}</button>
          </div>)}
        </div>
      </div>
    </div>
  </div>;
}
