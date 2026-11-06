import type { GridSettings } from '../model';
import type { AppEntry } from '../protocol';
import { Sheet, SheetButton } from '../ui/Sheet';
import { RecentApp, USAGE_ACCESS_TEXT } from './RecentsTile';

type PressHandler = (event: PointerEvent) => void;

/** The recent apps as a sheet, for the "Show recent apps" action. */
export function RecentsSheet({
  entries,
  access,
  grid,
  columns,
  bottom,
  pressApp,
  onAllow,
  onClose,
  badgeOf,
}: {
  entries: ReadonlyArray<AppEntry>;
  access: boolean;
  grid: GridSettings;
  columns: number;
  bottom: number;
  pressApp: (packageName: string) => PressHandler;
  onAllow: () => void;
  onClose: () => void;
  badgeOf: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  return (
    <Sheet title="Recent apps" bottom={bottom} onClose={onClose}>
      {!access && (
        <>
          <div class="row-detail">{USAGE_ACCESS_TEXT}</div>
          <SheetButton label="Allow usage access" onPress={onAllow} />
        </>
      )}
      {access && entries.length === 0 && <div class="row-detail">No recent apps yet.</div>}
      {access && entries.length > 0 && (
        <div class="recents sheet-recents" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
          {entries.map(app => (
            <RecentApp key={app.packageName} app={app} grid={{ ...grid, showLabels: true }} iconSize={Math.min(grid.iconSize, 52)} onPress={pressApp(app.packageName)} badgeOf={badgeOf} />
          ))}
        </div>
      )}
    </Sheet>
  );
}
