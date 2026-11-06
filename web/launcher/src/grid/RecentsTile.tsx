import type { GridSettings } from '../model';
import type { AppEntry } from '../protocol';
import { Icon, radius } from '../ui/Icon';

type PressHandler = (event: PointerEvent) => void;

/** The explanation without usage access. One text, so the tile, the sheet and the settings say the same. */
export const USAGE_ACCESS_TEXT =
  'Recent apps need usage access. Android then tells Florb which apps you opened and when. Florb keeps that on the phone: it never goes to the sync server or to websites.';

/** One recent app as the Pixel launcher shows a suggestion: the icon in a soft ring, and a quiet label. */
export function RecentApp({
  app,
  grid,
  iconSize,
  onPress,
  badgeOf,
}: {
  app: AppEntry | undefined;
  grid: GridSettings;
  iconSize: number;
  onPress?: PressHandler;
  badgeOf?: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  // An empty place keeps its ring, so the row does not jump when the list grows.
  return (
    <div class={`tile recent${app === undefined ? ' empty' : ' press'}`} onPointerDown={onPress} aria-label={app?.label}>
      <div class="recent-ring" style={{ width: `${iconSize}px`, height: `${iconSize}px`, borderRadius: `${radius(grid.iconShape, iconSize)}px` }}>
        {app !== undefined && <Icon app={app} size={iconSize} shape={grid.iconShape} badge={badgeOf?.([app.packageName])} />}
      </div>
      {grid.showLabels && <div class="label recent-label">{app?.label ?? ' '}</div>}
    </div>
  );
}

/**
 * The recent apps on the grid (Pixel style). No DOM listeners of its own (press.ts), so the layout editor draws it too: no folder box, one app per cell, newest first. Without usage access the
 * tile explains why it is empty; a tap opens the setting.
 */
export function RecentsTile({
  w,
  h,
  entries,
  access,
  grid,
  iconSize,
  swipes,
  pressTile,
  pressApp,
  pressAllow,
  badgeOf,
}: {
  w: number;
  h: number;
  /** The recent apps to show (`recentApps`), at most w × h. */
  entries: ReadonlyArray<AppEntry>;
  access: boolean;
  grid: GridSettings;
  iconSize: number;
  swipes: string;
  pressTile: PressHandler;
  pressApp: (packageName: string) => PressHandler;
  /** A press on the tile without usage access: a tap opens the setting. */
  pressAllow: PressHandler;
  badgeOf?: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  const swipeAttribute = swipes === '' ? undefined : swipes;
  if (!access) {
    return (
      <div class="recents-card press" onPointerDown={pressAllow} aria-label="Recent apps: allow usage access" data-florb-swipe={swipeAttribute}>
        <span class="recents-title">Recent apps</span>
        {/* One row has room only for a short line; the sheet and taller tiles explain it in full. */}
        {w * h > 1 && <span class="recents-text">{h > 1 ? USAGE_ACCESS_TEXT : 'Florb needs usage access to show them.'}</span>}
        <span class="recents-allow">Allow usage access</span>
      </div>
    );
  }
  const places = Array.from({ length: w * h }, (_, index) => entries[index]);
  return (
    <div
      class="recents"
      style={{ gridTemplateColumns: `repeat(${w}, 1fr)`, gridTemplateRows: `repeat(${h}, 1fr)` }}
      onPointerDown={pressTile}
      aria-label="Recent apps"
      data-florb-swipe={swipeAttribute}
    >
      {places.map((app, index) => (
        <RecentApp key={app?.packageName ?? `empty-${index}`} app={app} grid={grid} iconSize={iconSize} onPress={app === undefined ? undefined : pressApp(app.packageName)} badgeOf={badgeOf} />
      ))}
    </div>
  );
}
