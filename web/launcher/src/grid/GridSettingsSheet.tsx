import { saveGridSettings } from '../data';
import { COLOR_SOURCES, FOLDER_DENSITY_STEP, FOLDER_OPEN_DELAY_STEP, GRID_LIMITS, ICON_SHAPES, NOTIFICATION_DOTS, type GridSettings, type LauncherData } from '../model';
import { call, useLauncher } from '../store';
import { Choice, Sheet, SheetButton, Stepper, Toggle } from '../ui/Sheet';

/** The grid settings: the stored data of the launcher pages, so they sync with the layout. Changes show at once. */
export function GridSettingsSheet({
  data,
  bottom,
  onClose,
  onGestures,
  onFolderStyle,
}: {
  data: LauncherData;
  bottom: number;
  onClose: () => void;
  onGestures: () => void;
  /** Opens the folder style of every folder or of dynamic folders (README R85). */
  onFolderStyle: (level: 'all' | 'dynamic') => void;
}) {
  const grid = data.grid;
  const access = useLauncher().notifications.access;
  const change = <K extends keyof GridSettings>(key: K, value: GridSettings[K]) => saveGridSettings(data, { ...grid, [key]: value });
  return (
    // A short sheet that leaves the top of the grid in sight: a change of columns or rows shows there at once (R42).
    <Sheet title="Grid settings" bottom={bottom} onClose={onClose} short>
      <Stepper label="Columns" value={grid.columns} range={GRID_LIMITS.columns} onChange={value => change('columns', value)} />
      <Stepper label="Rows" value={grid.rows} range={GRID_LIMITS.rows} onChange={value => change('rows', value)} />
      <Stepper label="Icon size" value={grid.iconSize} range={GRID_LIMITS.iconSize} step={2} onChange={value => change('iconSize', value)} />
      <Stepper label="Folder density" value={grid.folderDensity} range={GRID_LIMITS.folderDensity} step={FOLDER_DENSITY_STEP} onChange={value => change('folderDensity', value)} />
      <div class="row-detail">App slots of a folder per cell on each axis. At 1.5 a folder two cells wide holds three apps across.</div>
      <Stepper label="Folder open delay" value={grid.folderOpenDelay} range={GRID_LIMITS.folderOpenDelay} step={FOLDER_OPEN_DELAY_STEP} onChange={value => change('folderOpenDelay', value)} />
      <div class="row-detail">Milliseconds that a dragged app rests on a folder before the folder opens, so you can put the app at a place in it.</div>
      <SheetButton label="Folder style…" onPress={() => onFolderStyle('all')} />
      <SheetButton label="Dynamic folder style…" onPress={() => onFolderStyle('dynamic')} />
      <div class="row-detail">The box and the open folder. Long-press one folder, then Style…, to change only that folder.</div>
      <Choice label="Icon shape" options={ICON_SHAPES} value={grid.iconShape} onChange={value => change('iconShape', value)} />
      <Toggle label="App names under icons" value={grid.showLabels} onChange={value => change('showLabels', value)} />
      <Toggle label="Dock" value={grid.dockEnabled} onChange={value => change('dockEnabled', value)} />
      <Toggle label="Lock layout" value={grid.lockLayout} onChange={value => change('lockLayout', value)} />
      <Toggle label="Allow overlap" value={grid.allowOverlap} onChange={value => change('allowOverlap', value)} />
      <div class="row-detail">Icons can sit on widgets and portals, and widgets on icons. Long-press a tile for Bring to front or Send to back. A portal stays under the icons.</div>
      <Choice label="Colours" options={COLOR_SOURCES} value={grid.colors} onChange={value => change('colors', value)} />
      <Choice label="Notification dots" options={NOTIFICATION_DOTS} value={grid.notificationDots} onChange={value => change('notificationDots', value)} />
      {!access && grid.notificationDots !== 'off' && (
        <>
          <div class="row-detail">
            Dots need notification access. Android then shows Florb your notifications. Florb keeps them on the phone: they never go to the sync server or to websites.
          </div>
          <SheetButton label="Allow notification access" onPress={() => call({ type: 'openNotificationAccess' })} />
        </>
      )}
      <SheetButton label="Gestures…" onPress={onGestures} />
      <SheetButton
        label="Launcher settings"
        onPress={() => {
          onClose();
          call({ type: 'openSettings' });
        }}
      />
    </Sheet>
  );
}
