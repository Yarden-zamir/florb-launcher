/**
 * Folder styles and "Show as its first app" (README R85, R28), for folders and dynamic folders alike. Pure functions:
 * the grid page, the canvas, the layout editor and the tests use them.
 */
import type { PaneColor } from '../../../src/color';
import type { ItemGestures } from './actions';
import type { AnyFolderTile, FolderColumns, FolderPreview, FolderStyle, GridSettings, IconShape, Tile } from './model';

/** Every field of a folder style, with Florb's look where nothing sets it. */
export type ResolvedFolderStyle = {
  /** Null: the theme's folder colour. */
  readonly box: PaneColor | null;
  readonly corner: IconShape;
  readonly border: boolean;
  readonly hideName: boolean;
  readonly preview: FolderPreview;
  /** Null: the theme's dim. */
  readonly panel: PaneColor | null;
  readonly blur: number;
  readonly columns: FolderColumns;
};

export type FolderKind = AnyFolderTile['kind'];

/** The style of a folder of `kind` with its own style `own`: own, then the dynamic default, then the global default. */
export function resolveFolderStyle(grid: Pick<GridSettings, 'iconShape' | 'folderStyle' | 'dynamicStyle'>, kind: FolderKind, own: FolderStyle | undefined): ResolvedFolderStyle {
  const style: FolderStyle = { ...grid.folderStyle, ...(kind === 'dynamic' ? grid.dynamicStyle : {}), ...own };
  return {
    box: style.box ?? null,
    corner: style.corner ?? grid.iconShape,
    border: style.border ?? true,
    hideName: style.hideName ?? false,
    preview: style.preview ?? 2,
    panel: style.panel ?? null,
    blur: style.blur ?? 0,
    columns: style.columns ?? 3,
  };
}

/** The style of a folder tile. */
export function styleOf(grid: Pick<GridSettings, 'iconShape' | 'folderStyle' | 'dynamicStyle'>, tile: AnyFolderTile): ResolvedFolderStyle {
  return resolveFolderStyle(grid, tile.kind, tile.style);
}

/** `style` with `key` set to `value`, or without `key` for undefined: then the field takes the next default again. */
export function withStyleField<K extends keyof FolderStyle>(style: FolderStyle, key: K, value: FolderStyle[K] | undefined): FolderStyle {
  const next: { -readonly [F in keyof FolderStyle]: FolderStyle[F] } = { ...style };
  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

/** A folder tile with its own style. An empty style leaves the key out. */
export function withOwnStyle<T extends AnyFolderTile>(tile: T, style: FolderStyle): T {
  const next: { -readonly [K in keyof T]: T[K] } = { ...tile };
  delete next.style;
  return Object.keys(style).length === 0 ? next : { ...next, style };
}

/** A folder tile with "Show as its first app" on or off. */
export function withCover<T extends AnyFolderTile>(tile: T, cover: boolean): T {
  const next: { -readonly [K in keyof T]: T[K] } = { ...tile };
  delete next.cover;
  return cover ? { ...next, cover: true } : next;
}

/** The first app of the tiles that a folder shows: of its entries, or of its rule now. Null without an app. */
export function firstApp(slots: ReadonlyArray<{ readonly tile: Tile }>): string | null {
  for (const slot of slots) {
    if (slot.tile.kind === 'app') {
      return slot.tile.packageName;
    }
  }
  return null;
}

/** The app that a folder shows and opens as its cover, or null: the cover is off, or the folder has no app. */
export function coverApp(tile: AnyFolderTile, slots: ReadonlyArray<{ readonly tile: Tile }>): string | null {
  return tile.cover === true ? firstApp(slots) : null;
}

/**
 * The gestures that a folder shown as its first app acts on: a tap opens `cover`, a swipe up opens the folder, and the
 * item's own gestures win over both. Computed, never stored, so a dynamic folder follows its first app as it changes.
 */
export function shownGestures(itemId: string, cover: string | null, gestures: ItemGestures | undefined): ItemGestures | undefined {
  return cover === null ? gestures : { tap: { kind: 'app', packageName: cover }, swipeUp: { kind: 'folder', itemId }, ...gestures };
}
