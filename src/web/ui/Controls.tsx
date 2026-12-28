export { Sheet } from '../../renderer/components/Sheet';

export function Switch({title, description, checked, change, disabled}: {
  title: string; description: string; checked: boolean; change: (next: boolean) => void; disabled?: boolean;
}) {
  return <button type="button" className="record option" role="switch" aria-checked={checked} aria-label={title}
    disabled={disabled} onClick={() => change(!checked)}>
    <span className="grow"><b>{title}</b><small>{description}</small></span>
    <span className="bw-switch" />
  </button>;
}
