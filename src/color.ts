/**
 * Colours `#RRGGBBAA` of the layout: the background of an Android widget pane (README R73) and the colours of a folder
 * style (README R85). No imports, so every module can use it without an import cycle.
 */

/** A colour `#RRGGBBAA` in CSS order: `AA` is the opacity. */
export type PaneColor = `#${string}`;

const HEX_DIGITS = '0123456789abcdefABCDEF';

/** `#RRGGBBAA`. The same rule as `PaneBackground.parse` in AppWidgetGrid.kt. */
export function isPaneColor(value: string): value is PaneColor {
  return value.length === 9 && value.startsWith('#') && [...value.slice(1)].every(char => HEX_DIGITS.includes(char));
}

/** The colour `#RRGGBB` and the opacity in percent (0 to 100) of a colour. */
export function colorParts(color: PaneColor): { readonly rgb: string; readonly opacity: number } {
  return { rgb: color.slice(0, 7), opacity: Math.round((parseInt(color.slice(7), 16) / 255) * 100) };
}

/** The colour of `rgb` (`#RRGGBB`) at `opacity` percent. Throws for a colour that is not `#RRGGBB`. */
export function paneColor(rgb: string, opacity: number): PaneColor {
  const color = `${rgb}${Math.round((Math.min(Math.max(opacity, 0), 100) / 100) * 255)
    .toString(16)
    .padStart(2, '0')}`;
  if (!isPaneColor(color)) {
    throw new Error(`${rgb} is not a colour #RRGGBB`);
  }
  return color;
}

