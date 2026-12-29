/**
 * An app grid pane drawn like the phone draws it (web/launcher/src/grid/metrics.ts, FolderTile, Icon), with mouse
 * drags. Every drop goes through `applyDrop` (web/launcher/src/drop.ts), so the editor follows the phone's rules:
 * tiles under the drop place make room, an app on the centre of an app makes a folder, an app on a folder joins it,
 * a folder with one app left becomes that app. On the keyboard, Enter selects a tile or adds an app, and an arrow key
 * moves a tile by one cell.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PAGE_DOTS_HEIGHT, isLauncherPane, isOnMap, pageDotsHeight, type OnMapPane, type PageDots, type PaneSpec } from '../../../src/config';
import { coverApp, resolveFolderStyle, styleOf } from '../../launcher/src/folderStyle';
import { applyDrop, entryOf, reorderedTiles, type DragSource, type DropTarget, type Layout } from '../../launcher/src/drop';
import { drawOrder, firstFree, moveInList, packagesOn, resizeItem, tileApps } from '../../launcher/src/grid';
import { FolderTile } from '../../launcher/src/grid/FolderTile';
import { dateText } from '../../launcher/src/glance';
import { WidgetFrame } from '../../launcher/src/ui/WidgetFrame';
import { widgetFrameSrc } from '../../launcher/src/widget';
import { cellBox, dockIcon, dockSlotX, folderBox, folderRadius, iconRadius, metrics, scaledIcon, tileShape, type Metrics, type Shape } from '../../launcher/src/grid/metrics';
import { gridTarget } from '../../launcher/src/grid/target';
import { isFolder, isIconTile, newId, type GridItem, type IconTile, type LauncherData, type Tile } from '../../launcher/src/model';
import { Icon } from '../../launcher/src/ui/Icon';
import { TileIcon } from '../../launcher/src/ui/TileIcon';
import { slotsOf } from '../../launcher/src/grid/dynamic';
import { ruleApps } from '../../launcher/src/rules/match';
import { setGridPane, type Edit } from './layout';
import { appLabel, tileName, type Apps } from './names';
import { editorFacts } from './RuleFields';
import { followPointer, keys, Sticker } from './ui';

export type Selection = { readonly kind: 'item'; readonly id: string } | { readonly kind: 'dock'; readonly entryId: string } | null;

type Point = { readonly x: number; readonly y: number };

/** A drag of a tile. `fromList` marks an app from the app list, which is not on the grid yet. */
type Drag = {
  readonly source: DragSource;
  readonly fromList: boolean;
  /** Where the pointer holds the dragged box, from its top-left corner. */
  readonly offset: Point;
  readonly size: { readonly width: number; readonly height: number };
  /** The ghost: the tile's own shape inside the dragged box (`tileShape`). */
  readonly shape: Shape;
  readonly pointer: Point;
  readonly target: DropTarget | null;
  readonly preview: Layout | null;
};

type Resize = { readonly id: string; readonly w: number; readonly h: number; readonly ok: boolean };

/** The bars of a common phone with gesture navigation, in CSS pixels. The phone adds the page dots bar to the bottom. */
const BARS = { top: 24, bottom: 16 } as const;
const DRAG_START_PX = 5;

/** The phone fills the window height below the top bar, between a small and a large phone. */
function phoneSize(): { width: number; height: number } {
  const height = Math.round(Math.min(860, Math.max(560, window.innerHeight - 210)));
  return { width: Math.round(height * 0.47), height };
}

export function GridEditor({
  side,
  panes,
  pageDots,
  paneId,
  data,
  apps,
  installed,
  selection,
  onSelect,
  edit,
  notify,
}: {
  /** Drawn above the app list in the left column: the page map. */
  side: ComponentChildren;
  /** The page map and the dots settings: the phone draws the dots in a bar that it adds to `insets.bottom` (R30). */
  panes: ReadonlyArray<PaneSpec>;
  pageDots: PageDots;
  paneId: string;
  data: LauncherData;
  apps: Apps;
  /** Package names that the phone reported, in label order. */
  installed: ReadonlyArray<string>;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  edit: Edit;
  notify: (text: string) => void;
}) {
  const [size, setSize] = useState(phoneSize);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [resize, setResize] = useState<Resize | null>(null);
  const [filter, setFilter] = useState('');
  const screenRef = useRef<HTMLDivElement>(null);
  const removeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onResize = () => setSize(phoneSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const grid = data.grid;
  const gridSize = { columns: grid.columns, rows: grid.rows };
  const dots = pageDotsHeight(panes, pageDots);
  const m: Metrics = metrics(grid, size.width, size.height, { top: BARS.top, bottom: BARS.bottom, left: 0, right: 0, ime: 0, dots });
  const layout: Layout = { items: data.panes[paneId]?.items ?? [], dock: data.dock };
  /** The layout of the last render, for a drag that started before it: a field commits its text when a press starts. */
  const latestLayout = useRef(layout);
  latestLayout.current = layout;
  const labelOf = (packageName: string) => appLabel(apps, packageName);
  const iconLabel = (tile: IconTile) => tileName(tile, apps, panes);
  const save = (next: Layout) => edit(current => setGridPane(current, paneId, { items: next.items }, next.dock === latestLayout.current.dock ? undefined : next.dock));
  const place = (source: DragSource, to: { readonly col: number; readonly row: number }) => {
    const next = applyDrop(layout, source, { kind: 'cell', ...to }, gridSize, grid.columns, grid.allowOverlap);
    if (next !== null) {
      save(next);
    }
  };

  // --- Drop targets: the Remove area, then the grid and the dock as on the phone (gridTarget). -------------------

  const findTarget = (client: Point, current: Pick<Drag, 'source' | 'offset'>): DropTarget | null => {
    const removeBox = removeRef.current?.getBoundingClientRect();
    if (removeBox !== undefined && client.x >= removeBox.left && client.x <= removeBox.right && client.y >= removeBox.top && client.y <= removeBox.bottom) {
      return { kind: 'remove' };
    }
    const screen = screenRef.current?.getBoundingClientRect();
    if (screen === undefined) {
      return null;
    }
    const x = client.x - screen.left;
    const y = client.y - screen.top;
    if (x < 0 || y < 0 || x > screen.width || y > screen.height) {
      return null;
    }
    return gridTarget(m, latestLayout.current, grid, current.source, current.offset, { x, y });
  };

  const withTarget = (press: Omit<Drag, 'target' | 'preview'>): Drag => {
    const { source } = press;
    const current = source.from === 'grid' ? { ...press, source: { ...source, item: latestLayout.current.items.find(item => item.id === source.item.id) ?? source.item } } : press;
    const target = findTarget(current.pointer, current);
    return { ...current, target, preview: target === null ? null : applyDrop(latestLayout.current, current.source, target, gridSize, grid.columns, grid.allowOverlap) };
  };

  /** Starts a press. A move of a few pixels turns it into a drag; a release before that is a click. */
  const press = (source: DragSource, fromList: boolean, onClick: () => void) => (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const tile = source.from === 'grid' ? cellBox(m, source.item) : { width: m.cellW, height: m.cellH };
    const offset = source.from === 'grid' ? { x: start.x - box.left, y: start.y - box.top } : { x: tile.width / 2, y: tile.height / 2 };
    // The ghost has the shape of the tile on the grid (`tileShape`), relative to the dragged box.
    const carried: Tile = source.from === 'grid' ? source.item.tile : source.entry.tile;
    const scale = (source.from === 'grid' ? source.item.iconScale : source.entry.iconScale) ?? 1;
    const shape = tileShape(m, grid, { x: 0, y: 0, width: tile.width, height: tile.height }, carried, scale);
    let dragging = false;
    let latest: Drag | null = null;
    const move = (moveEvent: PointerEvent) => {
      const pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragging && Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_START_PX) {
        return;
      }
      dragging = true;
      latest = withTarget({ source, fromList, offset, size: { width: tile.width, height: tile.height }, shape, pointer });
      setDrag(latest);
    };
    followPointer(event, move, lifted => {
      setDrag(null);
      if (!dragging) {
        if (lifted) {
          onClick();
        }
      } else if (lifted && latest?.preview != null) {
        save(latest.preview);
        if (latest.target?.kind === 'remove') {
          onSelect(null);
        }
      }
    });
  };

  const pressResize = (item: GridItem) => (event: PointerEvent) => {
    const screen = screenRef.current?.getBoundingClientRect();
    if (screen === undefined) {
      return;
    }
    const box = cellBox(m, item);
    let latest: Resize = { id: item.id, w: item.w, h: item.h, ok: true };
    const move = (moveEvent: PointerEvent) => {
      const w = Math.max(1, Math.round((moveEvent.clientX - screen.left - box.x) / m.cellW));
      const h = Math.max(1, Math.round((moveEvent.clientY - screen.top - box.y) / m.cellH));
      latest = { id: item.id, w, h, ok: resizeItem(latestLayout.current.items, item.id, w, h, gridSize, grid.allowOverlap) !== null };
      setResize(latest);
    };
    followPointer(event, move, lifted => {
      setResize(null);
      const next = lifted && latest.ok ? resizeItem(latestLayout.current.items, item.id, latest.w, latest.h, gridSize, grid.allowOverlap) : null;
      if (next !== null && (latest.w !== item.w || latest.h !== item.h)) {
        save({ ...latestLayout.current, items: next });
      }
    });
  };

  // --- What to draw ----------------------------------------------------------------------------------------------

  const target = drag?.target ?? null;
  // While a tile drags over a cell, the other tiles already stand where the drop puts them.
  const shown = target?.kind === 'cell' && drag?.preview != null ? drag.preview : layout;
  const draggedId = drag?.source.from === 'grid' ? drag.source.item.id : null;
  const draggedEntry = drag === null ? null : entryOf(drag.source);
  const draggedFromDock = drag?.source.from === 'dock' ? drag.source.entry.id : null;
  const dock = draggedFromDock === null ? shown.dock : shown.dock.filter(entry => entry.id !== draggedFromDock);
  const selectedItem = selection?.kind === 'item' ? layout.items.find(item => item.id === selection.id) : undefined;
  const onGrid = packagesOn(layout.items);
  const needle = filter.trim().toLocaleLowerCase();
  const listed = installed.filter(name => needle === '' || labelOf(name).toLocaleLowerCase().includes(needle) || name.includes(needle));

  /** A drop place or a resize frame: the box and the corner of the tile there (`tileShape`), as on the phone. */
  const slot = (shape: Shape, className: string) => (
    <div class={className} style={{ left: `${shape.x}px`, top: `${shape.y}px`, width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }} />
  );

  return (
    <div class="pane-view">
      <div class="side-column">
        {side}
        <div class="card app-list">
        <div class="section-label">Apps on the phone</div>
        <input
          class="field"
          placeholder="Search apps"
          value={filter}
          data-tip="Filter the apps by name or package name."
          onInput={event => setFilter(event.currentTarget.value)}
        />
        <ul class="app-rows">
          {listed.map(packageName => {
            const app = apps.get(packageName);
            return (
              <li
                key={packageName}
                class="app-row"
                data-tip={`${packageName}. Drag onto the grid, a folder or the dock, or press Enter to add it.`}
                {...keys(`Add ${labelOf(packageName)}`, () => {
                  const free = firstFree(layout.items, 1, 1, gridSize);
                  if (free === null) {
                    notify('The grid has no free cell.');
                  } else {
                    place({ from: 'list', entry: { id: newId('app'), tile: { kind: 'app', packageName } } }, free);
                    notify(`Added ${labelOf(packageName)} at column ${free.col + 1}, row ${free.row + 1}.`);
                  }
                })}
                onPointerDown={press({ from: 'list', entry: { id: newId('app'), tile: { kind: 'app', packageName } } }, true, () => undefined)}
              >
                <Icon app={app} size={28} shape={grid.iconShape} />
                <span class="app-name">{labelOf(packageName)}</span>
                {(onGrid.has(packageName) || layout.dock.some(entry => tileApps(entry.tile).includes(packageName))) && <span class="placed" aria-label="On this grid">●</span>}
                {app?.hidden === true && <span class="muted small">hidden</span>}
              </li>
            );
          })}
          {listed.length === 0 && <li class="muted">{installed.length === 0 ? 'The phone has not sent its app list yet.' : 'No app matches.'}</li>}
        </ul>
      </div>
      </div>

      <div class="phone-column">
        <div class="phone card" style={{ width: `${size.width + 16}px` }}>
          <div
            ref={screenRef}
            class={`screen${grid.lockLayout ? ' locked' : ''}`}
            style={{ width: `${size.width}px`, height: `${size.height}px` }}
            onPointerDown={() => onSelect(null)}
          >
            {drawOrder(shown.items).map(item => {
              const box = cellBox(m, item);
              const tile = item.tile;
              const selected = selection?.kind === 'item' && selection.id === item.id;
              const select = () => onSelect({ kind: 'item', id: item.id });
              return (
                <div
                  key={item.id}
                  class={`item${selected ? ' selected' : ''}${item.id === draggedId ? ' lifted' : ''}${target?.kind === 'merge' && target.itemId === item.id ? ' merge' : ''}`}
                  style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
                  {...keys(`${tileName(tile, apps, panes)}, column ${item.col + 1}, row ${item.row + 1}`, select, (dx, dy) => {
                    const to = { col: item.col + dx, row: item.row + dy };
                    if (to.col >= 0 && to.row >= 0 && to.col + item.w <= grid.columns && to.row + item.h <= grid.rows) {
                      place({ from: 'grid', item }, to);
                    }
                  })}
                >
                  {isIconTile(tile) ? (
                    (() => {
                      const icon = scaledIcon(m.iconSize, item.iconScale ?? 1, box.width, box.height, grid.showLabels);
                      return (
                        <div class="tile" data-tip={`${iconLabel(tile)} · ${tile.kind === 'app' ? tile.packageName : tile.kind}`} onPointerDown={press({ from: 'grid', item }, false, select)}>
                          {/* The editor never gets shortcut icons or contact photos: the app icon or a letter shows. */}
                          <TileIcon tile={tile} apps={apps} size={icon.size} shape={grid.iconShape} privateImages={false} />
                          {icon.label && <div class="label">{iconLabel(tile)}</div>}
                        </div>
                      );
                    })()
                  ) : tile.kind === 'portal' ? (
                    // The pane itself shows only on the phone (R68): its box with its name.
                    (() => {
                      const shape = tileShape(m, grid, box, tile);
                      const name = panes.find(pane => pane.id === tile.paneId)?.label ?? 'Missing pane';
                      return (
                        <div class="tile portal" data-tip={`Portal of the pane ${name}. Click to edit it on the right.`} onPointerDown={press({ from: 'grid', item }, false, select)}>
                          <div class="portal-box" style={{ left: `${shape.x - box.x}px`, top: `${shape.y - box.y}px`, width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }}>
                            {name}
                          </div>
                          {tile.showName === true && <div class="label portal-label" style={{ top: `${shape.y - box.y + shape.height + 4}px` }}>{name}</div>}
                        </div>
                      );
                    })()
                  ) : tile.kind === 'glance' ? (
                    <div class="tile glance-preview" data-tip="At a Glance (R74). The phone fills in the event, the weather and the status lines. Click to edit it on the right." onPointerDown={press({ from: 'grid', item }, false, select)}>
                      <strong>{dateText(new Date())}</strong>
                      <span class="muted small">Next event · weather{tile.city === undefined ? '' : ` in ${tile.city}`} · {tile.lines} status {tile.lines === 1 ? 'line' : 'lines'}</span>
                    </div>
                  ) : tile.kind === 'widget' ? (
                    <div class="tile widget" data-tip="Widget. Click to edit its HTML on the right." onPointerDown={press({ from: 'grid', item }, false, select)}>
                      <WidgetFrame src={widgetFrameSrc(tile.widget)} title="Widget" />
                    </div>
                  ) : tile.kind === 'dynamic' ? (
                    // The editor shows the apps that it can compute; rules that read app use show them only on the phone.
                    <FolderTile
                      kind="dynamic"
                      style={styleOf(grid, tile)}
                      name={tile.name}
                      slots={slotsOf(ruleApps(tile.rule, editorFacts(apps, data)))}
                      overflow={tile.overflow}
                      w={item.w}
                      h={item.h}
                      apps={apps}
                      grid={grid}
                      iconSize={m.iconSize}
                      cellW={m.cellW}
                      cellH={m.cellH}
                      hidden={null}
                      dropping={false}
                      cover={coverApp(tile, slotsOf(ruleApps(tile.rule, editorFacts(apps, data))))}
                      note={item.w * item.h > 1 ? 'Fills on the phone' : '⟲'}
                      privateImages={false}
                      swipes=""
                      label={`Dynamic folder ${tile.name}`}
                      pressFolder={press({ from: 'grid', item }, false, select)}
                      pressSlot={() => press({ from: 'grid', item }, false, select)}
                    />
                  ) : (
                    <FolderTile
                      kind="folder"
                      style={styleOf(grid, tile)}
                      name={tile.name}
                      slots={(drag === null ? null : reorderedTiles(drag, item.id)) ?? tile.tiles}
                      overflow={tile.overflow}
                      w={item.w}
                      h={item.h}
                      apps={apps}
                      grid={grid}
                      iconSize={m.iconSize}
                      cellW={m.cellW}
                      cellH={m.cellH}
                      hidden={drag?.source.from === 'folder' && drag.source.folderId === item.id ? drag.source.entry.id : null}
                      dropping={drag !== null && reorderedTiles(drag, item.id) !== null}
                      cover={coverApp(tile, tile.tiles)}
                      privateImages={false}
                      swipes=""
                      label={`Folder ${tile.name}`}
                      pressFolder={press({ from: 'grid', item }, false, select)}
                      pressSlot={id => {
                        const entry = tile.tiles.find(candidate => candidate.id === id);
                        if (entry === undefined) {
                          throw new RangeError(`No tile ${id} in folder ${item.id}`);
                        }
                        return press({ from: 'folder', folderId: item.id, entry }, false, select);
                      }}
                    />
                  )}
                </div>
              );
            })}

            {target?.kind === 'cell' &&
              drag !== null &&
              slot(
                { ...drag.shape, x: drag.shape.x + cellBox(m, { ...target, w: 1, h: 1 }).x, y: drag.shape.y + cellBox(m, { ...target, w: 1, h: 1 }).y },
                `drop-slot${drag.preview === null ? ' blocked' : ''}`,
              )}
            {target?.kind === 'merge' &&
              (() => {
                const onto = layout.items.find(item => item.id === target.itemId);
                if (onto === undefined) {
                  return null;
                }
                const box = folderBox(cellBox(m, onto), m, grid.showLabels);
                const corner = (isFolder(onto.tile) ? styleOf(grid, onto.tile) : resolveFolderStyle(grid, 'folder', undefined)).corner;
                return slot({ ...box, radius: folderRadius(corner, m.iconSize, box) }, 'drop-slot merge');
              })()}

            {selectedItem !== undefined && !isIconTile(selectedItem.tile) && drag === null && (
              (() => {
                const box = tileShape(m, grid, cellBox(m, resize?.id === selectedItem.id ? { ...selectedItem, w: resize.w, h: resize.h } : selectedItem), selectedItem.tile);
                return (
                  <>
                    {resize !== null && slot(box, `drop-slot${resize.ok ? '' : ' blocked'}`)}
                    <div
                      class="resize-handle"
                      data-tip={`Drag to resize the folder${resize === null ? '' : `: ${resize.w} × ${resize.h}`}.`}
                      style={{ left: `${Math.min(box.x + box.width - 18, m.width - 32)}px`, top: `${Math.min(box.y + box.height - 18, m.dockTop - 32)}px` }}
                      onPointerDown={pressResize(selectedItem)}
                    >
                      ⤡
                    </div>
                  </>
                );
              })()
            )}

            {dots > 0 && <PageDotsPreview panes={panes.filter(isOnMap)} currentId={paneId} bottom={BARS.bottom} />}

            {grid.dockEnabled &&
              (() => {
                // Over the dock, the dock already stands as the drop leaves it; the dragged tile shows as its drop place.
                const dockList = target?.kind === 'dock' && drag?.preview != null ? drag.preview.dock : dock;
                const landing = target?.kind === 'dock' && drag?.preview != null ? draggedEntry : null;
                const landingIndex = landing === null ? -1 : dockList.findIndex(entry => entry.id === landing.id);
                const landingIcon = landing === null || landingIndex < 0 ? null : dockIcon(m, dockSlotX(m, dockList.length, landingIndex), landing.iconScale ?? 1);
                return (
                  <>
                    <div class="dock" style={{ top: `${m.dockTop}px`, height: `${m.dockH}px` }}>
                      {dockList.map((entry, index) =>
                        entry.id === landing?.id ? null : (
                          <div
                            key={entry.id}
                            class={`dock-slot${selection?.kind === 'dock' && selection.entryId === entry.id ? ' selected' : ''}`}
                            style={{ left: `${dockSlotX(m, dockList.length, index)}px`, width: `${m.cellW}px` }}
                            data-tip={`${iconLabel(entry.tile)} in the dock`}
                            {...keys(`${iconLabel(entry.tile)} in the dock`, () => onSelect({ kind: 'dock', entryId: entry.id }), dx => dx !== 0 && save({ ...layout, dock: moveInList(layout.dock, index, index + dx) }))}
                            onPointerDown={press({ from: 'dock', entry }, false, () => onSelect({ kind: 'dock', entryId: entry.id }))}
                          >
                            <TileIcon tile={entry.tile} apps={apps} size={scaledIcon(m.iconSize, entry.iconScale ?? 1, m.cellW, m.dockH, false).size} shape={grid.iconShape} privateImages={false} />
                          </div>
                        ),
                      )}
                      {target?.kind === 'dock' && drag?.preview === null && <div class="dock-full">Dock full</div>}
                    </div>
                    {landing !== null && landingIcon !== null && slot({ ...landingIcon, radius: iconRadius(landing.tile, grid.iconShape, landingIcon.width) }, 'drop-slot')}
                  </>
                );
              })()}
          </div>
        </div>
        <div ref={removeRef} class={`remove-zone${target?.kind === 'remove' ? ' active' : ''}${drag === null || drag.fromList ? ' idle' : ''}`} data-tip="Drop a tile here to remove it from the grid.">
          {drag !== null && !drag.fromList ? 'Drop here to remove' : 'Remove: drag a tile here'}
        </div>
        <div class="grid-facts">
          <Sticker tone="info" tip="Columns × rows of every app grid." tilt={-2}>
            {grid.columns} × {grid.rows}
          </Sticker>
          {grid.lockLayout && (
            <Sticker tone="wait" tip="Lock layout is on: the phone allows no moves. The editor still can change the layout." tilt={2}>
              Locked on phone
            </Sticker>
          )}
        </div>
      </div>

      {drag !== null && (
        <div class="ghost" style={{ left: `${drag.pointer.x - drag.offset.x}px`, top: `${drag.pointer.y - drag.offset.y}px`, width: `${drag.size.width}px`, height: `${drag.size.height}px` }}>
          {/* The tile's own shape (`tileShape`), lifted a little like on the phone. */}
          <div class="ghost-shape" style={{ left: `${drag.shape.x}px`, top: `${drag.shape.y}px`, width: `${drag.shape.width}px`, height: `${drag.shape.height}px` }}>
            {draggedEntry !== null ? (
              <TileIcon tile={draggedEntry.tile} apps={apps} size={drag.shape.width} shape={grid.iconShape} privateImages={false} />
            ) : (
              <div class="folder-box" style={{ width: '100%', height: '100%', borderRadius: `${drag.shape.radius}px` }} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The collapsed page dots as the phone draws them over the pane (PageDotsView.kt): the row of the shown pane, the
 * rows above and below half visible and faded, the rest cut off. Launcher panes round, websites square, the shown pane
 * bright.
 */
function PageDotsPreview({ panes, currentId, bottom }: { panes: ReadonlyArray<OnMapPane>; currentId: string; bottom: number }) {
  const xs = panes.map(pane => pane.at.x);
  const minX = Math.min(...xs);
  const step = 6 + 5;
  const window = PAGE_DOTS_HEIGHT - 2 * 3;
  const currentY = panes.find(pane => pane.id === currentId)?.at.y ?? 0;
  return (
    <div class="page-dots" style={{ bottom: `${bottom + 3}px`, width: `${(Math.max(...xs) - minX) * step + 6}px`, height: `${window}px` }}>
      {panes.flatMap(pane => {
        const distance = Math.abs(pane.at.y - currentY);
        return distance > 1
          ? []
          : [
              <span
                key={pane.id}
                class={`${isLauncherPane(pane) ? 'round' : ''}${pane.id === currentId ? ' current' : ''}`}
                style={{ left: `${(pane.at.x - minX) * step}px`, top: `${window / 2 - 3 + (currentY - pane.at.y) * step}px`, opacity: distance === 0 ? 1 : 0.45 }}
              />,
            ];
      })}
    </div>
  );
}
