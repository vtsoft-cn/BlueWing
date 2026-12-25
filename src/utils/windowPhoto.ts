import type { Appearance } from '../types/appearance';

// Percent transparent, not opacity. Keys double as CSS custom properties.
export const glassAreas = [
  ['rail', '侧边栏', 28],
  ['header', '顶部状态栏', 40],
  ['page', '页面底色', 65],
  ['cards', '其他页面卡片', 21],
  ['gateway', '连接面板', 62],
  ['vpn', '企业 VPN', 37],
  ['traffic', '实时流量', 32],
  ['leaders', '应用流量排行', 32],
  ['quick', '底部快捷入口', 39],
] as const;

export type GlassArea = typeof glassAreas[number][0];
export type Transparency = Record<GlassArea, number>;
export type PhotoOptions = { enabled: boolean; illustrated: boolean; glass: Transparency };

export function photoOptions(raw?: unknown): PhotoOptions {
  const input = raw && typeof raw === 'object' ? raw as Partial<PhotoOptions> : {};
  const glass = {} as Transparency;
  for (const [area, , fallback] of glassAreas) {
    const n = input.glass?.[area];
    glass[area] = typeof n === 'number' && Number.isFinite(n)
      ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
  }
  return { enabled: input.enabled !== false, illustrated: input.illustrated === true, glass };
}

// A presentation override only. Switching the photo off must also restore
// the original illustration strength and animation preferences.
export function connectionLook(look: Appearance, hideArt: boolean): Appearance {
  return hideArt && look.intensity ? { ...look, intensity: 0 } : look;
}
