import { saveGridSettings } from '../data';
import { GRID_LIMITS, ICON_SHAPES, type GridSettings, type LauncherData } from '../model';
import { call } from '../store';
import { Choice, Sheet, SheetButton, Stepper, Toggle } from '../ui/Sheet';

/** The grid settings: the stored data of the launcher pages, so they sync with the layout. Changes show at once. */
export function GridSettingsSheet({ data, bottom, onClose }: { data: LauncherData; bottom: number; onClose: () => void }) {
  const grid = data.grid;
  const change = <K extends keyof GridSettings>(key: K, value: GridSettings[K]) => saveGridSettings(data, { ...grid, [key]: value });
  return (
    <Sheet title="Grid settings" bottom={bottom} onClose={onClose}>
      <Stepper label="Columns" value={grid.columns} range={GRID_LIMITS.columns} onChange={value => change('columns', value)} />
      <Stepper label="Rows" value={grid.rows} range={GRID_LIMITS.rows} onChange={value => change('rows', value)} />
      <Stepper label="Icon size" value={grid.iconSize} range={GRID_LIMITS.iconSize} step={2} onChange={value => change('iconSize', value)} />
      <Choice label="Icon shape" options={ICON_SHAPES} value={grid.iconShape} onChange={value => change('iconShape', value)} />
      <Toggle label="App names under icons" value={grid.showLabels} onChange={value => change('showLabels', value)} />
      <Toggle label="Dock" value={grid.dockEnabled} onChange={value => change('dockEnabled', value)} />
      <Toggle label="Page map dots" value={grid.pageIndicator} onChange={value => change('pageIndicator', value)} />
      <Toggle label="Lock layout" value={grid.lockLayout} onChange={value => change('lockLayout', value)} />
      <Toggle label="Double-tap to lock the screen" value={grid.doubleTapToLock} onChange={value => change('doubleTapToLock', value)} />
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
