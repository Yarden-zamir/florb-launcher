import type { PaneColor } from '../../../src/color';
import { withStyleField, type ResolvedFolderStyle } from '../../launcher/src/folderStyle';
import { FOLDER_BLUR, FOLDER_BLUR_STEP, FOLDER_COLUMNS, FOLDER_PREVIEWS, ICON_SHAPES, type FolderStyle } from '../../launcher/src/model';
import { PaneColorFields } from './PaneForm';
import { Segmented } from './ui';
import { asLabel } from '../../../src/config';

/** Where the fields act: every folder, every dynamic folder, or one folder (README R85). */
export type StyleLevel = 'all' | 'dynamic' | 'one';

const DEFAULT = 'default';
const DEFAULT_TIP: Record<StyleLevel, string> = {
  all: "Florb's own look.",
  dynamic: 'The same as the folder style of every folder.',
  one: 'The default: the dynamic folder style for a dynamic folder, else the folder style of every folder.',
};
const DEFAULT_TEXT: Record<StyleLevel, string> = { all: "Florb's", dynamic: 'Like folders', one: 'Default' };
/** The colour that a new colour field starts from. */
const START: Record<'box' | 'panel', PaneColor> = { box: '#ffffff38', panel: '#181a20db' };
const BLURS: ReadonlyArray<number> = Array.from({ length: (FOLDER_BLUR[1] - FOLDER_BLUR[0]) / FOLDER_BLUR_STEP + 1 }, (_, index) => FOLDER_BLUR[0] + index * FOLDER_BLUR_STEP);

/**
 * The fields of a folder style (README R85), the same as the phone's Style sheet. `Default` leaves a field out of the
 * stored style, so it takes the value of the level below (`base`); the tip of `Default` says that value.
 */
export function FolderStyleFields({ level, style, base, onChange }: { level: StyleLevel; style: FolderStyle; base: ResolvedFolderStyle; onChange: (style: FolderStyle) => void }) {
  const set = <K extends keyof FolderStyle>(key: K, value: FolderStyle[K] | undefined) => onChange(withStyleField(style, key, value));
  const fallback = (now: string) => ({ value: DEFAULT, text: DEFAULT_TEXT[level], tip: `${DEFAULT_TIP[level]} Now: ${now}.` });

  const colorFields = (key: 'box' | 'panel', label: string, tip: string, now: PaneColor | null) => {
    const current = style[key];
    return (
      <>
        <Segmented
          label={label}
          value={current === undefined ? DEFAULT : 'color'}
          options={[fallback(now ?? 'the theme colour'), { value: 'color', text: 'Colour', tip: 'A colour of your choice, with its opacity.' }]}
          onChange={next => set(key, next === DEFAULT ? undefined : current ?? now ?? START[key])}
        />
        {current !== undefined && <PaneColorFields color={current} tip={tip} onChange={color => set(key, color)} />}
      </>
    );
  };

  return (
    <div class="folder-style" data-level={level}>
      <p class="muted small">Outside: the folder on the grid.</p>
      {colorFields('box', 'Box colour', 'The colour of the folder box. 0 % opacity shows only the apps.', base.box)}
      <Segmented
        label="Corner"
        value={style.corner ?? DEFAULT}
        options={[fallback(base.corner), ...ICON_SHAPES.map(shape => ({ value: shape, text: asLabel(shape), tip: `The corner of a ${shape} icon.` }))]}
        onChange={next => set('corner', next === DEFAULT ? undefined : ICON_SHAPES.find(shape => shape === next))}
      />
      <Segmented
        label="Rim"
        value={style.border === undefined ? DEFAULT : style.border ? 'on' : 'off'}
        options={[fallback(base.border ? 'on' : 'off'), { value: 'on', text: 'On', tip: 'A thin light line around the box.' }, { value: 'off', text: 'Off', tip: 'No line around the box.' }]}
        onChange={next => set('border', next === DEFAULT ? undefined : next === 'on')}
      />
      <Segmented
        label="Name"
        value={style.hideName === undefined ? DEFAULT : style.hideName ? 'hidden' : 'shown'}
        options={[
          fallback(base.hideName ? 'hidden' : 'shown'),
          { value: 'shown', text: 'Shown', tip: 'The name under the box, when the grid shows app names.' },
          { value: 'hidden', text: 'Hidden', tip: 'No name under the box. The box keeps its place and size.' },
        ]}
        onChange={next => set('hideName', next === DEFAULT ? undefined : next === 'hidden')}
      />
      <Segmented
        label="Preview"
        value={style.preview === undefined ? DEFAULT : String(style.preview)}
        options={[fallback(`${base.preview} × ${base.preview}`), ...FOLDER_PREVIEWS.map(side => ({ value: String(side), text: `${side} × ${side}`, tip: `${side * side} apps in a one-cell folder and in the last spot of a larger one.` }))]}
        onChange={next => set('preview', next === DEFAULT ? undefined : FOLDER_PREVIEWS.find(side => String(side) === next))}
      />
      <p class="muted small">Inside: the open folder on the phone.</p>
      {colorFields('panel', 'Background', 'The colour over the grid behind the open folder.', base.panel)}
      <Segmented
        label="Blur"
        value={style.blur === undefined ? DEFAULT : String(style.blur)}
        options={[fallback(`${base.blur} px`), ...BLURS.map(blur => ({ value: String(blur), text: blur === 0 ? 'None' : `${blur}`, tip: blur === 0 ? 'No blur.' : `The grid behind the open folder blurs by ${blur} px.` }))]}
        onChange={next => set('blur', next === DEFAULT ? undefined : Number(next))}
      />
      <Segmented
        label="Columns"
        value={style.columns === undefined ? DEFAULT : String(style.columns)}
        options={[fallback(String(base.columns)), ...FOLDER_COLUMNS.map(count => ({ value: String(count), text: String(count), tip: `${count} columns of apps, ${count * 4} on a page.` }))]}
        onChange={next => set('columns', next === DEFAULT ? undefined : FOLDER_COLUMNS.find(count => String(count) === next))}
      />
    </div>
  );
}
