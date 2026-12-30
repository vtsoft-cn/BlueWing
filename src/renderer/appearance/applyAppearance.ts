import { DEFAULT_SCENE, type Appearance } from '../../types/appearance';
import { presetIcons, themeVariables } from '../../utils/appearance';

export function applyAppearance(appearance: Appearance, isDark: boolean) {
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.dataset.scene = appearance.details?.skin || appearance.scene || DEFAULT_SCENE;
  root.dataset.effect = appearance.details?.effect || root.dataset.scene;
  root.dataset.icons = appearance.details?.iconStyle || presetIcons(root.dataset.scene);
  root.toggleAttribute('data-reduce-motion', appearance.reducedMotion);
  root.toggleAttribute('data-wing-response', appearance.flight && appearance.ambient && !appearance.reducedMotion);
  root.toggleAttribute('data-clean',appearance.details?.decoration===false);
  root.toggleAttribute('data-shaped',appearance.details?.radius!==undefined);
  // Remove overrides unique to the previous surface mode.
  for (const key of Array.from(root.style)) if (key.startsWith('--bw-slate-')) root.style.removeProperty(key);
  for (const [key, value] of Object.entries(themeVariables(appearance, isDark))) root.style.setProperty(key, value);
}
