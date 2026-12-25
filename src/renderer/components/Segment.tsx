import React from 'react';
import { useSelectionMotion } from '../hooks/motion';

type Props = React.HTMLAttributes<HTMLDivElement> & { value: string | number | boolean };
export function Segment({ children, className = '', value, ...props }: Props) {
  const ref = useSelectionMotion(value);
  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key) || event.altKey || event.ctrlKey) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:enabled'));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus({preventScroll:true});
    buttons[next].click();
  }
  return <div className={'bw-segment bw-sliding ' + className} role="group" ref={ref} onKeyDown={navigate} {...props}>
    {children}
  </div>;
}
