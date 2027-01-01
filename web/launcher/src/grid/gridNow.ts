import type { Layout } from '../drop';
import type { GridSize } from '../grid';
import type { LauncherData } from '../model';
import type { AppEntry } from '../protocol';
import type { Slot } from './FolderTile';
import type { Metrics } from './metrics';
import type { OverlayGeometry } from './overlayGeometry';

/** The open folder, or with `folderId` null the recent apps of the action "Show recent apps", and its page. */
export type Overlay = { readonly folderId: string | null; readonly page: number };

/**
 * The grid page as the last render shows it. A press lives longer than a render: its handlers read the newest values
 * from here, never from the render that they started in.
 */
export type GridNow = {
  readonly m: Metrics;
  readonly data: LauncherData;
  readonly layout: Layout;
  readonly gridSize: GridSize;
  readonly apps: ReadonlyMap<string, AppEntry>;
  readonly geometry: OverlayGeometry;
  readonly overlay: Overlay | null;
  /** The apps of each dynamic folder of this grid, by item id. */
  readonly dynamicSlots: ReadonlyMap<string, ReadonlyArray<Slot>>;
  /** Nothing moves: Lock layout, or a focus mode that shows the tiles in another way (README R81). */
  readonly locked: boolean;
};
