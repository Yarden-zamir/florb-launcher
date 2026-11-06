/** Sets the theme on the page. Kept apart from theme.ts, which has no DOM, so the root tests can import theme.ts. */
import type { ColorSource } from './model';
import type { Theme } from './protocol';
import { THEMED, themeVars } from './theme';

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
