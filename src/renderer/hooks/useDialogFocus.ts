import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

// Scoped to the active confirmation, which may sit above another editor.
export function useDialogFocus() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const panel = ref.current;
    if (!panel) return;
    const first = panel.querySelector<HTMLElement>('input[type=radio]:checked') ?? panel.querySelector('button');
    first?.focus({ preventScroll:true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll:true });
    };
  }, []);
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled:not([type=radio]), input[type=radio]:checked:enabled, summary'
    )].filter(item => item.tabIndex >= 0 && item.getClientRects().length);
    const index = stops.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === stops.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  }
  return { ref, onKeyDown };
}
