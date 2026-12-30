import { useState } from 'react';
import { pinLimit, readPins, writePins } from './targetPins';
import { reduceMotion } from '../hooks/motion';

export function useTargetPins(enabled: boolean, origin?: string) {
  const [pins,setPins]=useState(() => enabled ? readPins() : []);
  const [pinError,setPinError]=useState('');
  const pinned=!!origin && pins.includes(origin);
  function togglePin(button: HTMLButtonElement) {
    if (!enabled || !origin) return;
    if (!pinned && pins.length >= pinLimit) {
      setPinError('最多固定 ' + pinLimit + ' 个地址。点选已固定的地址，再点书签即可取消固定。');
      return;
    }
    try {
      setPins(writePins(pinned ? pins.filter(item => item !== origin) : [origin, ...pins]));
      setPinError('');
    } catch { setPinError('无法写入本机存储，常用地址未更改。'); return; }
    // Acknowledge a deliberate save, never replay on page entry or a live refresh.
    if (!pinned && !reduceMotion()) button.querySelector('svg')?.animate(
      [{transform:'scaleY(.72)'},{transform:'scaleY(1.12)'},{transform:'scaleY(1)'}],
      {duration:260,easing:'ease-out'});
  }
  return { pins, pinned, togglePin, pinError, setPinError };
}
