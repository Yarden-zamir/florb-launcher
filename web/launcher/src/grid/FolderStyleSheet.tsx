import { colorParts, paneColor, type PaneColor } from '../../../../src/color';
import { withStyleField, type ResolvedFolderStyle } from '../folderStyle';
import { FOLDER_BLUR, FOLDER_BLUR_STEP, FOLDER_COLUMNS, FOLDER_PREVIEWS, ICON_SHAPES, type FolderStyle } from '../model';
import { Choice, Sheet, SheetButton, Stepper } from '../ui/Sheet';

/** Where a style sheet acts: every folder, every dynamic folder, or one folder (README R85). */
export type StyleLevel = 'all' | 'dynamic' | 'one';

const DEFAULT = 'default';
/** The blur steps of the phone sheet, in CSS pixels. */
const BLURS: ReadonlyArray<number> = Array.from({ length: (FOLDER_BLUR[1] - FOLDER_BLUR[0]) / (FOLDER_BLUR_STEP * 2) + 1 }, (_, index) => FOLDER_BLUR[0] + index * FOLDER_BLUR_STEP * 2);
const TITLES: Record<StyleLevel, string> = { all: 'Folder style', dynamic: 'Dynamic folder style', one: 'Style of this folder' };
const DEFAULT_TEXT: Record<StyleLevel, string> = { all: "Florb's", dynamic: 'Like folders', one: 'Default' };

/** The named colours of the phone sheet. The layout editor picks any colour. */
const BOX_COLORS: Readonly<Record<string, PaneColor>> = { clear: '#ffffff00', light: '#ffffff47', dark: '#0000005c', blue: '#8fb8ff47' };
const PANEL_COLORS: Readonly<Record<string, PaneColor>> = { black: '#000000db', dark: '#181a20b0', light: '#ffffff40', clear: '#00000000' };

/** The name of a stored colour, `custom` for a colour from elsewhere (the layout editor), or `default`. */
function colorName(color: PaneColor | undefined, named: Readonly<Record<string, PaneColor>>): string {
  if (color === undefined) {
    return DEFAULT;
  }
  const rgb = colorParts(color).rgb.toLowerCase();
  return Object.entries(named).find(([, value]) => colorParts(value).rgb.toLowerCase() === rgb)?.[0] ?? 'custom';
}

/**
 * The style of folders outside (the box) and inside (the open folder), for one level of README R85. Each row has
 * `default`: the field then takes the value of the level below (`base`), and the stored style leaves it out.
 */
export function FolderStyleSheet({
  level,
  style,
  base,
  bottom,
  onChange,
  onClose,
}: {
  level: StyleLevel;
  /** The stored style of this level: only the fields that it sets. */
  style: FolderStyle;
  /** The style without this level: what `default` shows. */
  base: ResolvedFolderStyle;
  bottom: number;
  onChange: (style: FolderStyle) => void;
  onClose: () => void;
}) {
  const set = <K extends keyof FolderStyle>(key: K, value: FolderStyle[K] | undefined) => onChange(withStyleField(style, key, value));
  const defaultLabel = { [DEFAULT]: DEFAULT_TEXT[level] };

  const colorRows = (key: 'box' | 'panel', label: string, named: Readonly<Record<string, PaneColor>>, fallback: PaneColor | null) => {
    const current = style[key];
    const name = colorName(current, named);
    const options = [DEFAULT, ...Object.keys(named), ...(name === 'custom' ? ['custom'] : [])];
    return (
      <>
        <Choice
          label={label}
          options={options}
          value={name}
          labels={defaultLabel}
          onChange={next => {
            if (next === DEFAULT) {
              set(key, undefined);
            } else if (next !== 'custom') {
              // A new colour keeps the opacity that shows now, so a change of colour alone never jumps.
              const opacity = current === undefined ? colorParts(named[next]).opacity : colorParts(current).opacity;
              set(key, paneColor(colorParts(named[next]).rgb, next === 'clear' ? 0 : opacity));
            }
          }}
        />
        {current !== undefined && name !== 'clear' && (
          <Stepper label="Opacity %" value={colorParts(current).opacity} range={[0, 100]} step={10} onChange={opacity => set(key, paneColor(colorParts(current).rgb, opacity))} />
        )}
        {current === undefined && fallback !== null && <div class="row-detail">Now {colorParts(fallback).rgb}, {colorParts(fallback).opacity} % from the level below.</div>}
      </>
    );
  };

  return (
    <Sheet title={TITLES[level]} bottom={bottom} onClose={onClose}>
      <h3>Outside: the folder on the grid</h3>
      {colorRows('box', 'Box colour', BOX_COLORS, base.box)}
      <Choice
        label="Corner"
        options={[DEFAULT, ...ICON_SHAPES]}
        value={style.corner ?? DEFAULT}
        labels={defaultLabel}
        onChange={next => set('corner', next === DEFAULT ? undefined : ICON_SHAPES.find(shape => shape === next))}
      />
      <Choice
        label="Rim"
        options={[DEFAULT, 'on', 'off']}
        value={style.border === undefined ? DEFAULT : style.border ? 'on' : 'off'}
        labels={defaultLabel}
        onChange={next => set('border', next === DEFAULT ? undefined : next === 'on')}
      />
      <Choice
        label="Name"
        options={[DEFAULT, 'shown', 'hidden']}
        value={style.hideName === undefined ? DEFAULT : style.hideName ? 'hidden' : 'shown'}
        labels={defaultLabel}
        onChange={next => set('hideName', next === DEFAULT ? undefined : next === 'hidden')}
      />
      <Choice
        label="Preview"
        options={[DEFAULT, ...FOLDER_PREVIEWS.map(String)]}
        value={style.preview === undefined ? DEFAULT : String(style.preview)}
        labels={{ ...defaultLabel, '2': '2 × 2', '3': '3 × 3' }}
        onChange={next => set('preview', next === DEFAULT ? undefined : FOLDER_PREVIEWS.find(side => String(side) === next))}
      />
      <div class="row-detail">The apps of a one-cell folder, and of the last spot of a larger folder that opens it.</div>
      <h3>Inside: the open folder</h3>
      {colorRows('panel', 'Background', PANEL_COLORS, base.panel)}
      <Choice
        label="Blur behind it"
        options={[DEFAULT, ...BLURS.map(String), ...(style.blur !== undefined && !BLURS.includes(style.blur) ? [String(style.blur)] : [])]}
        value={style.blur === undefined ? DEFAULT : String(style.blur)}
        labels={{ ...defaultLabel, '0': 'none' }}
        onChange={next => set('blur', next === DEFAULT ? undefined : Number(next))}
      />
      <Choice
        label="Columns"
        options={[DEFAULT, ...FOLDER_COLUMNS.map(String)]}
        value={style.columns === undefined ? DEFAULT : String(style.columns)}
        labels={defaultLabel}
        onChange={next => set('columns', next === DEFAULT ? undefined : FOLDER_COLUMNS.find(count => String(count) === next))}
      />
      {Object.keys(style).length > 0 && <SheetButton label={level === 'one' ? 'Use the default style' : 'Reset this style'} onPress={() => onChange({})} />}
    </Sheet>
  );
}
