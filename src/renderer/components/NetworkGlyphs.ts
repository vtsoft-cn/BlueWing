import { createLucideIcon } from 'lucide-react';

// Each path is a moving part. Keep the geometry identical on the Home
// shortcut, the destination menu and the controls within that section.
export const SplitRoute = createLucideIcon('SplitRoute', [
  ['path', {d:'M12 16 C12 11 5 14 5 8', key:'left'}],
  ['path', {d:'M12 16 C12 11 19 14 19 8', key:'right'}],
  ['circle', {cx:'5', cy:'5', r:'2.7', key:'direct'}],
  ['circle', {cx:'19', cy:'5', r:'2.7', key:'proxy'}],
  ['circle', {cx:'12', cy:'19', r:'2.7', key:'source'}],
]);

export const SplitApps = createLucideIcon('SplitApps', [
  ['rect', {x:'3', y:'3', width:'7', height:'7', rx:'1.8', key:'a'}],
  ['rect', {x:'14', y:'3', width:'7', height:'7', rx:'1.8', key:'b'}],
  ['rect', {x:'3', y:'14', width:'7', height:'7', rx:'1.8', key:'c'}],
  ['rect', {x:'14.25', y:'14.25', width:'6.5', height:'6.5', rx:'1.6', transform:'rotate(45 17.5 17.5)', key:'routed'}],
]);

export const SpeedDial = createLucideIcon('SpeedDial', [
  ['path', {d:'M3.9 19a10 10 0 1 1 16.2 0', key:'dial'}],
  ['path', {d:'M5 13h1.5 M7 8l1 1 M12 6v1.5 M19 13h-1.5', key:'ticks'}],
  ['path', {d:'M12 14l5-6', className:'bw-dial-needle', key:'needle'}],
  ['circle', {cx:'12',cy:'14',r:'1.1', key:'pivot'}],
]);
