/**
 * The colours of the bundled launcher panes (README R33). With `grid.colors` = `wallpaper` and a palette from the phone,
 * folders, panels, the app list and accents take the wallpaper's colours; else Florb's own colours of styles.css stay.
 * Labels follow `lightWallpaper` in both cases. No DOM in `themeVars`, so tests cover it.
 */
import type { ColorSource } from './model';
import type { Theme } from './protocol';

/** The CSS custom properties of styles.css that the palette sets. */
const THEMED = ['--folder', '--folder-border', '--panel', '--accent', '--search', '--scrim'] as const;
export type ThemeVars = Readonly<Record<(typeof THEMED)[number], string>>;

/** The CSS values for the palette, or null for Florb's own colours. */
export function themeVars(theme: Theme, source: ColorSource): ThemeVars | null {
  const palette = theme.palette;
  if (source === 'fixed' || palette === null) {
    return null;
  }
  const mix = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
  return {
    '--folder': mix(palette.primary, 26),
    '--folder-border': mix(palette.primary, 38),
    '--panel': mix(palette.surface, 95),
    '--accent': palette.primary,
    '--search': mix(palette.secondary, 22),
    '--scrim': mix(palette.surface, 88),
  };
}

/** Sets the theme on the page: the light-wallpaper class, and the palette's values (or removes them). */
export function applyTheme(theme: Theme, source: ColorSource): void {
  const root = document.documentElement;
  root.classList.toggle('light-wallpaper', theme.lightWallpaper);
  const vars = themeVars(theme, source);
  for (const name of THEMED) {
    if (vars === null) {
      root.style.removeProperty(name);
    } else {
      root.style.setProperty(name, vars[name]);
    }
  }
}
