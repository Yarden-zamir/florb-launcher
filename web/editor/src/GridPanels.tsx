/** The side panels of a grid pane: the selected tile or dock app, and the grid settings (R25). */
import type { ComponentChildren } from 'preact';
import { asLabel, type PaneSpec } from '../../../src/config';
import { applyDrop, type DropTarget, type Layout } from '../../launcher/src/drop';
import { addDynamic, addGlance, addWidget, firstFree, moveInList, removeItem, resizeItem, withIconScale } from '../../launcher/src/grid';
import { resolveFolderStyle, withCover, withOwnStyle } from '../../launcher/src/folderStyle';
import {
  COLOR_SOURCES,
  FOLDER_DENSITY_STEP,
  FOLDER_OPEN_DELAY_STEP,
  FOLDER_OVERFLOWS,
  GLANCE_LINES,
  GRID_LIMITS,
  ICON_SCALE,
  ICON_SHAPES,
  KEYS,
  NAME_LIMIT,
  NOTIFICATION_DOTS,
  isIconTile,
  toJson,
  type AnyFolderTile,
  type ColorSource,
  type DockEntry,
  type FolderOverflow,
  type GridItem,
  type GridSettings,
  type IconShape,
  type IconTile,
  type LauncherData,
  type NotificationDots,
  type PortalTile,
} from '../../launcher/src/model';
import { PRESETS } from '../../launcher/src/rules/presets';
import { TAG_LIMITS, cleanTag, sameTag, withAppTags } from '../../launcher/src/rules/tags';
import { RuleFields } from './RuleFields';
import { TileIcon } from '../../launcher/src/ui/TileIcon';
import type { Selection } from './GridEditor';
import { setGridPane, setGridSettings, setLauncherKeys, type Edit } from './layout';
import { appLabel, appOptions, paneLabel, tileName, type Apps } from './names';
import { Button, Field, SectionLabel, Segmented, Select, Stepper, Switch } from './ui';
import { WidgetFields } from './WidgetFields';
import { FolderStyleFields } from './FolderStyleFields';
import { EXAMPLE_WIDGET } from '../../launcher/src/widget';
import { withCity, withWeatherApp } from '../../launcher/src/glance';

/** The icon scale of one app (README R41) in percent, in steps of 5 like the slider on the phone. */
function IconScaleStepper({ value, onChange }: { value: number; onChange: (scale: number) => void }) {
  const [low, high] = ICON_SCALE;
  return (
    <Stepper
      label="Icon size %"
      tip="The icon size of this app, relative to the grid icon size. A larger icon takes the space of the name first, and never covers the next cell."
      value={Math.round(value * 100)}
      min={Math.round(low * 100)}
      max={Math.round(high * 100)}
      step={5}
      onChange={percent => onChange(percent / 100)}
    />
  );
}

const OVERFLOW_TEXT: Record<FolderOverflow, { text: string; tip: string }> = {
  preview: { text: 'Preview', tip: 'Apps that do not fit show as a small preview grid in the last spot (2 × 2 or 3 × 3, by the folder style).' },
  horizontal: { text: 'Sideways', tip: 'The folder scrolls its apps sideways.' },
  vertical: { text: 'Up/down', tip: 'The folder scrolls its apps up and down.' },
};

const COLORS_TEXT: Record<ColorSource, { text: string; tip: string }> = {
  fixed: { text: 'Fixed', tip: "Florb's own colours for folders, panels and the app list." },
  wallpaper: { text: 'Wallpaper', tip: "The wallpaper's colours (Material You on Android 12 and later) for folders, panels and the app list." },
};

const DOTS_TEXT: Record<NotificationDots, { text: string; tip: string }> = {
  off: { text: 'Off', tip: 'No notification dots.' },
  dot: { text: 'Dot', tip: 'A dot on apps and folders with notifications. It needs notification access on the phone.' },
  count: { text: 'Count', tip: 'A dot with the number of notifications. It needs notification access on the phone.' },
};

const SHAPE_TIP: Record<IconShape, string> = {
  circle: 'Round icons.',
  squircle: 'Icons with soft, large corners.',
  rounded: 'Icons with small round corners.',
  square: 'Square icons with very small corners.',
};

export function TilePanel({
  paneId,
  panes,
  data,
  selection,
  apps,
  edit,
  onSelect,
}: {
  paneId: string;
  /** Every pane of the layout: a portal (R68) names one. */
  panes: ReadonlyArray<PaneSpec>;
  data: LauncherData;
  selection: Selection;
  apps: Apps;
  edit: Edit;
  onSelect: (selection: Selection) => void;
}) {
  const layout: Layout = { items: data.panes[paneId]?.items ?? [], dock: data.dock };
  const size = { columns: data.grid.columns, rows: data.grid.rows };
  const save = (next: Layout) => edit(config => setGridPane(config, paneId, { items: next.items }, next.dock === layout.dock ? undefined : next.dock));

  if (selection === null) {
    const withWidget = addWidget(layout.items, size, EXAMPLE_WIDGET);
    const withGlance = addGlance(layout.items, size);
    const free = addDynamic(layout.items, size, PRESETS[0]) !== null;
    return (
      <div class="panel-body">
        <p class="muted small">Click a tile or a dock app to edit it. Drag tiles to move them, and drag apps from the list to add them.</p>
        <div class="button-row">
          <Button
            tip={withWidget === null ? 'The grid has no free row.' : 'Add a widget (R38) with an example clock at the first free place. Edit its HTML after.'}
            disabled={withWidget === null}
            onClick={() => withWidget !== null && save({ ...layout, items: withWidget })}
          >
            Add widget
          </Button>
          <Button
            tip={withGlance === null ? 'The grid has no free row.' : 'Add an At a Glance tile (R74): the date, the next event, the weather and status lines, at the first free row.'}
            disabled={withGlance === null}
            onClick={() => withGlance !== null && save({ ...layout, items: withGlance })}
          >
            Add At a Glance
          </Button>
        </div>
        <SectionLabel>Add dynamic folder</SectionLabel>
        <p class="muted small">A folder that fills itself by rules (R70), at the first free row. Edit its rules after.</p>
        <div class="button-row wrap">
          {PRESETS.map(preset => (
            <Button
              key={preset.name}
              tip={free ? `Add the dynamic folder "${preset.name}".` : 'The grid has no free row.'}
              disabled={!free}
              onClick={() => {
                const next = addDynamic(layout.items, size, preset);
                if (next !== null) {
                  save({ ...layout, items: next });
                }
              }}
            >
              + {preset.name}
            </Button>
          ))}
        </div>
      </div>
    );
  }

  if (selection.kind === 'dock') {
    const index = layout.dock.findIndex(entry => entry.id === selection.entryId);
    const entry = layout.dock[index];
    if (entry === undefined) {
      return <p class="muted small">This tile is not in the dock any more.</p>;
    }
    return (
      <div class="panel-body">
        <SectionLabel>Dock tile</SectionLabel>
        <TileLine tile={entry.tile} apps={apps} shape={data.grid.iconShape} />
        {entry.tile.kind === 'app' && <TagsField packageName={entry.tile.packageName} data={data} edit={edit} />}
        {entry.tile.kind === 'app' && (
          <IconScaleStepper
            value={entry.iconScale ?? 1}
            onChange={scale => save({ ...layout, dock: layout.dock.map(other => (other.id === entry.id ? withIconScale(other, scale) : other)) })}
          />
        )}
        <div class="button-row">
          <Button tip="Move this tile one place to the left in the dock." disabled={index === 0} onClick={() => save({ ...layout, dock: moveInList(layout.dock, index, index - 1) })}>
            ← Left
          </Button>
          <Button tip="Move this tile one place to the right in the dock." disabled={index === layout.dock.length - 1} onClick={() => save({ ...layout, dock: moveInList(layout.dock, index, index + 1) })}>
            Right →
          </Button>
          <Button
            danger
            tip="Take this tile out of the dock."
            onClick={() => {
              save({ ...layout, dock: layout.dock.filter(other => other.id !== entry.id) });
              onSelect(null);
            }}
          >
            Remove
          </Button>
        </div>
      </div>
    );
  }

  const item: GridItem | undefined = layout.items.find(candidate => candidate.id === selection.id);
  if (item === undefined) {
    return <p class="muted small">This tile is not on the grid any more.</p>;
  }
  const { tile } = item;
  const setItem = (next: GridItem) => save({ ...layout, items: layout.items.map(other => (other.id === item.id ? next : other)) });
  const setTile = (next: GridItem['tile']) => setItem({ ...item, tile: next });
  const canResize = (w: number, h: number) => resizeItem(layout.items, item.id, w, h, size, data.grid.allowOverlap);
  const resize = (w: number, h: number) => {
    const items = canResize(w, h);
    if (items !== null) {
      save({ ...layout, items });
    }
  };
  /** The panel of this tile: its kind and place, its size, its own fields and Remove. */
  const panel = (kind: string, removeTip: string, children: ComponentChildren) => (
    <div class="panel-body">
      <SectionLabel>
        {kind} at column {item.col + 1}, row {item.row + 1}
      </SectionLabel>
      {!isIconTile(tile) && (
        <>
          <Stepper label="Width" tip="Columns that the tile spans. It grows to the right and must fit next to the other tiles." value={item.w} min={1} max={canResize(item.w + 1, item.h) === null ? item.w : item.w + 1} onChange={w => resize(w, item.h)} />
          <Stepper label="Height" tip="Rows that the tile spans. It grows down and must fit above the other tiles." value={item.h} min={1} max={canResize(item.w, item.h + 1) === null ? item.h : item.h + 1} onChange={h => resize(item.w, h)} />
        </>
      )}
      {children}
      <div class="button-row">
        <Button
          danger
          tip={removeTip}
          onClick={() => {
            save({ ...layout, items: removeItem(layout.items, item.id) });
            onSelect(null);
          }}
        >
          Remove
        </Button>
      </div>
    </div>
  );

  switch (tile.kind) {
    case 'app':
      return panel(
        'App',
        'Remove this app from the grid. It stays installed and in the app list.',
        <>
          <TileLine tile={tile} apps={apps} shape={data.grid.iconShape} />
          <TagsField packageName={tile.packageName} data={data} edit={edit} />
          <IconScaleStepper value={item.iconScale ?? 1} onChange={scale => setItem(withIconScale(item, scale))} />
        </>,
      );
    case 'shortcut':
    case 'contact':
    case 'link':
    case 'unknown':
      return panel(tile.kind === 'unknown' ? 'Tile' : asLabel(tile.kind), 'Remove this tile from the grid.', <TileLine tile={tile} apps={apps} shape={data.grid.iconShape} />);
    case 'widget':
      return panel(
        'Widget',
        'Remove the widget from the grid.',
        <>
          <p class="muted small">It only shows: a tap, a long press and a drag act on the tile. Set its gestures on the phone. For a widget that takes touches, use a widget pane.</p>
          <WidgetFields widget={tile.widget} onChange={widget => setTile({ kind: 'widget', widget })} />
        </>,
      );
    case 'portal':
      return panel(
        'Portal',
        'Remove the portal from the grid. The pane stays in the layout.',
        <>
          <p class="muted small">The phone shows this pane here (R68): its taps and scrolls go to the pane. A pane in a portal leaves its map cell, so an off-map pane fits best.</p>
          <Select
            label="Pane"
            tip="The pane that the portal shows."
            value={tile.paneId}
            options={[
              ...(panes.some(pane => pane.id === tile.paneId) ? [] : [[tile.paneId, `Missing pane (${tile.paneId})`] as const]),
              ...panes.filter(pane => pane.id !== paneId).map(pane => [pane.id, `${paneLabel(pane)} ${pane.at === null ? '(off the map)' : `(map ${pane.at.x}, ${pane.at.y})`}`] as const),
            ]}
            onChange={id => setTile({ ...tile, paneId: id })}
          />
          <Switch label="Show the name" tip="The pane's name under the portal." checked={tile.showName === true} onChange={show => setTile(withPortalName(tile, show))} />
        </>,
      );
    case 'glance':
      return panel(
        'At a Glance',
        'Remove the At a Glance tile from the grid.',
        <>
          <p class="muted small">The date, the next calendar event, the weather from Open-Meteo, and the status lines of panes (R74). The phone fills them in.</p>
          <Stepper
            label="Status lines"
            tip="Rows kept for the status lines of panes (a page's meta florb-glance), so the tile never changes when a line comes."
            value={tile.lines}
            min={GLANCE_LINES[0]}
            max={GLANCE_LINES[1]}
            onChange={lines => setTile({ ...tile, lines })}
          />
          <Segmented
            label="Temperature"
            value={tile.units}
            options={[
              { value: 'celsius' as const, text: '°C', tip: 'Degrees Celsius.' },
              { value: 'fahrenheit' as const, text: '°F', tip: 'Degrees Fahrenheit.' },
            ]}
            onChange={units => setTile({ ...tile, units })}
          />
          <Field
            label="Weather city"
            tip="The place of the weather. Empty: the phone's coarse location, after the person allows it on the phone."
            value={tile.city ?? ''}
            placeholder="Where the phone is"
            onCommit={text => {
              const next = withCity(tile, text);
              if (next !== null) {
                setTile(next);
              }
            }}
          />
          <Select
            label="Weather app"
            tip="The app that a tap on the weather opens. None: a web search for the weather."
            value={tile.weatherApp}
            options={[['', 'A web search'], ...(tile.weatherApp !== undefined && !apps.has(tile.weatherApp) ? [[tile.weatherApp, `${tile.weatherApp} (not installed)`] as const] : []), ...appOptions(apps, [...apps.keys()]).sort((a, b) => a[1].localeCompare(b[1]))]}
            onChange={app => setTile(withWeatherApp(tile, app === '' ? null : app))}
          />
        </>,
      );
    case 'folder':
    case 'dynamic':
      return panel(
        tile.kind === 'dynamic' ? 'Dynamic folder' : 'Folder',
        tile.kind === 'dynamic' ? 'Remove the dynamic folder from the grid. The apps stay where they are.' : 'Remove the folder and its tiles from the grid. The apps stay installed.',
        <>
          <FolderFields folder={tile} data={data} onChange={setTile} />
          {tile.kind === 'dynamic' ? (
            <>
              <SectionLabel>Rule</SectionLabel>
              <p class="muted small">The rule sorts the apps, so this folder has no order of its own. Pin an app to put it first.</p>
              <RuleFields rule={tile.rule} apps={apps} data={data} onChange={rule => setTile({ ...tile, rule })} />
            </>
          ) : (
            <FolderTiles folderId={item.id} tiles={tile.tiles} layout={layout} data={data} apps={apps} save={save} />
          )}
        </>,
      );
  }
}

/** `showName` is only ever `true` in the layout. Every other field stays. */
function withPortalName({ showName: _, ...tile }: PortalTile, show: boolean): PortalTile {
  return show ? { ...tile, showName: true } : tile;
}

/** The fields that a folder and a dynamic folder share (README R85). */
function FolderFields({ folder, data, onChange }: { folder: AnyFolderTile; data: LauncherData; onChange: (folder: AnyFolderTile) => void }) {
  return (
    <>
      <Field
        label="Name"
        tip="The name under the folder. On the phone, a tap on the name of the open folder renames it too."
        value={folder.name}
        onCommit={text => {
          const name = text.trim().slice(0, NAME_LIMIT);
          if (name !== '') {
            onChange({ ...folder, name });
          }
        }}
      />
      <Segmented label="More apps" value={folder.overflow} options={FOLDER_OVERFLOWS.map(value => ({ value, ...OVERFLOW_TEXT[value] }))} onChange={overflow => onChange({ ...folder, overflow })} />
      <Switch
        label="Show as its first app"
        tip={`The box shows the first app of the ${folder.kind === 'dynamic' ? 'rule now' : 'folder'}; a tap opens it, a swipe up opens the folder (R28). Without an app it shows as a folder.`}
        checked={folder.cover === true}
        onChange={cover => onChange(withCover(folder, cover))}
      />
      <SectionLabel>Style of this folder</SectionLabel>
      <FolderStyleFields level="one" style={folder.style ?? {}} base={resolveFolderStyle(data.grid, folder.kind, undefined)} onChange={style => onChange(withOwnStyle(folder, style))} />
    </>
  );
}

/** The tiles of a folder in their order. Each change goes through the drop rule of a drag. */
function FolderTiles({ folderId, tiles, layout, data, apps, save }: { folderId: string; tiles: ReadonlyArray<DockEntry>; layout: Layout; data: LauncherData; apps: Apps; save: (layout: Layout) => void }) {
  const size = { columns: data.grid.columns, rows: data.grid.rows };
  const drop = (entry: DockEntry, target: DropTarget) => applyDrop(layout, { from: 'folder', folderId, entry }, target, size, size.columns);
  const saveIf = (next: Layout | null) => next !== null && save(next);
  /** To the first cell that is free without the tile. */
  const takeOut = (entry: DockEntry) => {
    const lifted = drop(entry, { kind: 'remove' });
    const cell = lifted === null ? null : firstFree(lifted.items, 1, 1, size);
    saveIf(cell === null ? null : drop(entry, { kind: 'cell', ...cell }));
  };
  return (
    <>
      <SectionLabel>Tiles, in order</SectionLabel>
      <ul class="plain-list">
        {tiles.map((entry, index) => {
          const name = tileName(entry.tile, apps, []);
          return (
            <li key={entry.id}>
              <TileIcon tile={entry.tile} apps={apps} size={26} shape={data.grid.iconShape} privateImages={false} />
              <span class="app-name">{name}</span>
              <span class="icon-buttons">
                <Button tip="Move this tile one place up in the folder." label={`Move ${name} up`} disabled={index === 0} onClick={() => saveIf(drop(entry, { kind: 'folder', folderId, index: index - 1 }))}>
                  ↑
                </Button>
                <Button tip="Move this tile one place down in the folder." label={`Move ${name} down`} disabled={index === tiles.length - 1} onClick={() => saveIf(drop(entry, { kind: 'folder', folderId, index: index + 1 }))}>
                  ↓
                </Button>
                <Button tip="Take this tile out of the folder, to the first free cell of the grid." label={`Take ${name} out`} onClick={() => takeOut(entry)}>
                  Out
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** A tile of one cell: its icon, its name and what it is (README R47). Shortcuts, contacts and links come from the phone. */
function TileLine({ tile, apps, shape }: { tile: IconTile; apps: Apps; shape: IconShape }) {
  return (
    <div class="app-line">
      <TileIcon tile={tile} apps={apps} size={40} shape={shape} privateImages={false} />
      <div>
        <div class="strong">{tileName(tile, apps, [])}</div>
        {tile.kind === 'app' ? <code>{tile.packageName}</code> : <span class="muted small">{TILE_DETAIL[tile.kind](tile as never, apps)}</span>}
      </div>
    </div>
  );
}

const TILE_DETAIL: { readonly [K in Exclude<IconTile['kind'], 'app'>]: (tile: Extract<IconTile, { kind: K }>, apps: Apps) => string } = {
  shortcut: (tile, apps) => `A shortcut of ${appLabel(apps, tile.packageName)}. The phone shows its own icon.`,
  contact: () => 'A contact. The phone shows the photo; the editor never gets it.',
  link: tile => `Opens ${tile.url} outside the launcher.`,
  unknown: () => 'A newer version of Florb made this tile. It stays in the layout as it is.',
};

export function GridSettingsPanel({ data, edit }: { data: LauncherData; edit: Edit }) {
  const grid = data.grid;
  const set = (next: GridSettings) => edit(config => setGridSettings(config, data, next));
  const [columnsLow, columnsHigh] = GRID_LIMITS.columns;
  const [rowsLow, rowsHigh] = GRID_LIMITS.rows;
  const [iconLow, iconHigh] = GRID_LIMITS.iconSize;
  return (
    <div class="panel-body">
      <p class="muted small">These settings hold for every app grid. A new column or row count moves tiles that no longer fit, like on the phone, and the old count gives the old layout back.</p>
      <Stepper label="Columns" tip="Columns of every app grid, and places in the dock." value={grid.columns} min={columnsLow} max={columnsHigh} onChange={columns => set({ ...grid, columns })} />
      <Stepper label="Rows" tip="Rows of every app grid." value={grid.rows} min={rowsLow} max={rowsHigh} onChange={rows => set({ ...grid, rows })} />
      <Stepper label="Icon size" tip="Icon size in CSS pixels. The cells limit the size that shows." value={grid.iconSize} min={iconLow} max={iconHigh} onChange={iconSize => set({ ...grid, iconSize })} />
      <Stepper
        label="Folder density"
        tip="App slots of a folder per cell that it spans, on each axis: floor(cells × density), at least one per cell. At 1.5 a folder of 2 cells holds 3 apps across, of 4 cells 6."
        value={grid.folderDensity}
        min={GRID_LIMITS.folderDensity[0]}
        max={GRID_LIMITS.folderDensity[1]}
        step={FOLDER_DENSITY_STEP}
        onChange={folderDensity => set({ ...grid, folderDensity })}
      />
      <Stepper
        label="Folder open delay"
        tip="Milliseconds that a dragged tile rests on a folder before the folder opens under it, so the tile can go to a place in the folder. A quick drop adds it at the end."
        value={grid.folderOpenDelay}
        min={GRID_LIMITS.folderOpenDelay[0]}
        max={GRID_LIMITS.folderOpenDelay[1]}
        step={FOLDER_OPEN_DELAY_STEP}
        onChange={folderOpenDelay => set({ ...grid, folderOpenDelay })}
      />
      <Segmented label="Icon shape" value={grid.iconShape} options={ICON_SHAPES.map(value => ({ value, text: asLabel(value), tip: SHAPE_TIP[value] }))} onChange={iconShape => set({ ...grid, iconShape })} />
      <Switch label="App names" tip="Show the name under each icon." checked={grid.showLabels} onChange={showLabels => set({ ...grid, showLabels })} />
      <Switch label="Dock" tip="Show the dock row at the bottom of every grid." checked={grid.dockEnabled} onChange={dockEnabled => set({ ...grid, dockEnabled })} />
      <Switch label="Lock layout" tip="On the phone: no moving, resizing or removing." checked={grid.lockLayout} onChange={lockLayout => set({ ...grid, lockLayout })} />
      <Switch
        label="Allow overlap"
        tip="Widgets and portals share cells with icons (R77): a drop on them lands on top, and Bring to front or Send to back sets the order. A portal stays under the icons."
        checked={grid.allowOverlap}
        onChange={allowOverlap => set({ ...grid, allowOverlap })}
      />
      <Segmented label="Colours" value={grid.colors} options={COLOR_SOURCES.map(value => ({ value, ...COLORS_TEXT[value] }))} onChange={colors => set({ ...grid, colors })} />
      <Segmented
        label="Notification dots"
        value={grid.notificationDots}
        options={NOTIFICATION_DOTS.map(value => ({ value, ...DOTS_TEXT[value] }))}
        onChange={notificationDots => set({ ...grid, notificationDots })}
      />
      <SectionLabel>Folder style</SectionLabel>
      <p class="muted small">Every folder (R85). A folder's own style, in its panel, goes over this.</p>
      <FolderStyleFields level="all" style={grid.folderStyle} base={resolveFolderStyle({ ...grid, folderStyle: {}, dynamicStyle: {} }, 'folder', undefined)} onChange={folderStyle => set({ ...grid, folderStyle })} />
      <SectionLabel>Dynamic folder style</SectionLabel>
      <p class="muted small">Dynamic folders, over the folder style. They always carry the small rules sign in their top left corner.</p>
      <FolderStyleFields level="dynamic" style={grid.dynamicStyle} base={resolveFolderStyle({ ...grid, dynamicStyle: {} }, 'dynamic', undefined)} onChange={dynamicStyle => set({ ...grid, dynamicStyle })} />
    </div>
  );
}

/** The tags of an app (README R71), as text with commas. They are in the layout, so the phone gets them. */
function TagsField({ packageName, data, edit }: { packageName: string; data: LauncherData; edit: Edit }) {
  const own = data.tags[packageName] ?? [];
  return (
    <Field
      label="Tags"
      tip={`Words for dynamic folders, with commas between them. At most ${TAG_LIMITS.perApp} tags of ${TAG_LIMITS.length} characters.`}
      value={own.join(', ')}
      placeholder="work, travel"
      onCommit={text => {
        const list: string[] = [];
        for (const part of text.split(',')) {
          const tag = cleanTag(part);
          if (tag !== null && !list.some(other => sameTag(other, tag))) {
            list.push(tag);
          }
        }
        edit(config => setLauncherKeys(config, { [KEYS.tags]: toJson(withAppTags(data.tags, packageName, list.slice(0, TAG_LIMITS.perApp))) }));
      }}
    />
  );
}
