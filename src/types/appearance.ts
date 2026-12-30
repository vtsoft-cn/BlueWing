export type SurfaceMode = 'system' | 'light' | 'dark';

export interface SurfaceColors {
  background?: string;
  panel?: string;
  border?: string;
  upload?: string;
  icon?: string;
  highlight?: string;
}

export type ConnectionPhase = 'offline' | 'pending' | 'online';
export type ButtonColors = Partial<Record<ConnectionPhase, string>>;

export const iconStyles = {line:'线条',duo:'双色',soft:'柔彩',square:'棱角'} as const;
export type IconStyle = keyof typeof iconStyles;

export type MenuGlass = {
  tint?: 'theme' | 'none' | 'custom';
  color?: string;
  strength?: number;
  blur?: number;
};

export interface Details {
  glass?: MenuGlass;
  iconStyle?: IconStyle;
  emblem?: string;
  buttons?: ButtonColors;
  pulse?: boolean;
  effect?: string;
  /** Change the surrounding controls independently of the artwork. */
  skin?: string;
  light?: SurfaceColors;
  dark?: SurfaceColors;
  radius?: number;
  thickness?: number;
  shadow?: number;
  speed?: number;
  decoration?: boolean;
}

export interface SceneOptions {
  /** An absent scene uses the default preset in either surface mode. */
  scene?: string;
  accent?: string;
  intensity: number;
  ambient: boolean;
  details?: Details;
}

export interface SavedScene extends SceneOptions {
  name: string;
  mode: SurfaceMode;
}

export interface Appearance extends SceneOptions {
  reducedMotion: boolean;
  /** Global preference. Choosing a different scene must not re-enable flights. */
  flight: boolean;
  saved: SavedScene[];
}

export const DEFAULT_SCENE = 'letter';
export function defaultAppearance(): Appearance {
  return {scene:DEFAULT_SCENE, intensity:100, ambient:true, reducedMotion:false, flight:true, saved:[]};
}
