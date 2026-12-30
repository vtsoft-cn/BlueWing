import { reduceMotion } from './motion';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

// CSS shortens a reversed transition when the user closes during entry.
// Follow that particular transition instead of leaving an invisible modal behind.
export function useFinishExit<T extends HTMLElement = HTMLDivElement>(exiting: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    if (!exiting) return;
    const layer = ref.current;
    const opacity = layer?.getAnimations?.().find(a => 'transitionProperty' in a && a.transitionProperty === 'opacity');
    if (!opacity && (!layer || getComputedStyle(layer).opacity === '0' || reduceMotion())) {
      onClose();
      return;
    }
    let active = true;
    const cancel = () => { active = false; window.clearTimeout(timer); };
    const finish = () => {
      if (!active) return;
      cancel();
      onClose();
    };
    const timer = window.setTimeout(finish, 220);
    void opacity?.finished.then(finish, finish);
    return cancel;
  }, [exiting]);
  return ref;
}

export function useModalExit<T extends HTMLElement = HTMLDivElement>(onClose: () => void) {
  const [exiting, setExiting] = useState(false);
  const closingRef = useRef(false);
  const exitRef = useFinishExit<T>(exiting, onClose);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (reduceMotion()) { onClose(); return; }
    setExiting(true);
  }, [onClose]);

  return { exiting, requestClose, exitRef };
}
