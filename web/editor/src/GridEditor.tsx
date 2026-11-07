/**
 * An app grid pane drawn like the phone draws it (web/launcher/src/grid/metrics.ts, FolderTile, Icon), with mouse
 * drags. Every drop goes through `applyDrop` (web/launcher/src/drop.ts), so the editor follows the phone's rules:
 * tiles under the drop place make room, an app on the centre of an app makes a folder, an app on a folder joins it,
 * a folder with one app left becomes that app.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isLauncherPane, pageDotsBand, type Config, type PageDots, type PaneSpec } from '../../../src/config';
import { coverApp } from '../../launcher/src/actions';
import { applyDrop, packageOf, sizeOf, type DragSource, type DropTarget, type Layout } from '../../launcher/src/drop';
import { packagesOn, resizeItem } from '../../launcher/src/grid';
import { FolderTile } from '../../launcher/src/grid/FolderTile';
import { RecentsTile } from '../../launcher/src/grid/RecentsTile';
import { WidgetFrame } from '../../launcher/src/ui/WidgetFrame';
import { widgetFrameSrc } from '../../launcher/src/widget';
import { cellBox, dockSlotX, metrics, scaledIcon, type Metrics } from '../../launcher/src/grid/metrics';
import { gridTarget } from '../../launcher/src/grid/target';
import { isIconTile, type GridItem, type LauncherData } from '../../launcher/src/model';
import type { AppEntry } from '../../launcher/src/protocol';
import { Icon } from '../../launcher/src/ui/Icon';
import { TileIcon } from '../../launcher/src/ui/TileIcon';
import { setGridPane } from './layout';
import { Sticker } from './ui';

export type Selection = { readonly kind: 'item'; readonly id: string } | { readonly kind: 'dock'; readonly packageName: string } | null;

type Point = { readonly x: number; readonly y: number };

/** A drag of a tile. `fromList` marks an app from the app list, which is not on the grid yet. */
type Drag = {
  readonly source: DragSource;
  readonly fromList: boolean;
  /** Where the pointer holds the dragged box, from its top-left corner. */
  readonly offset: Point;
  readonly size: { readonly width: number; readonly height: number };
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
}: {
  /** Drawn above the app list in the left column: the page map. */
  side: ComponentChildren;
  /** The page map and the dots settings: the phone draws the dots in a bar that it adds to `insets.bottom` (R30). */
  panes: ReadonlyArray<PaneSpec>;
  pageDots: PageDots;
  paneId: string;
  data: LauncherData;
  apps: ReadonlyMap<string, AppEntry>;
  /** Package names that the phone reported, in label order. */
  installed: ReadonlyArray<string>;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  edit: (change: (config: Config) => Config | null) => void;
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
  const dotsBand = pageDotsBand(panes, pageDots);
  const m: Metrics = metrics(grid, size.width, size.height, { top: BARS.top, bottom: BARS.bottom + dotsBand, left: 0, right: 0, ime: 0 });
  const layout: Layout = { items: data.panes[paneId]?.items ?? [], dock: data.dock };
  const labelOf = (packageName: string) => apps.get(packageName)?.label ?? packageName;
  const save = (next: Layout) => edit(current => setGridPane(current, paneId, { items: next.items }, next.dock === layout.dock ? undefined : next.dock));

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
    return gridTarget(m, layout, grid, current.source, current.offset, { x, y });
  };

  const withTarget = (current: Omit<Drag, 'target' | 'preview'>): Drag => {
    const target = findTarget(current.pointer, current);
    return { ...current, target, preview: target === null ? null : applyDrop(layout, current.source, target, gridSize, grid.columns) };
  };

  /** Starts a press. A move of a few pixels turns it into a drag; a release before that is a click. */
  const press = (source: DragSource, fromList: boolean, onClick: () => void) => (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const element = event.currentTarget as HTMLElement;
    const box = element.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const tile = source.from === 'grid' ? cellBox(m, source.item) : { width: m.cellW, height: m.cellH };
    const offset = source.from === 'grid' ? { x: start.x - box.left, y: start.y - box.top } : { x: tile.width / 2, y: tile.height / 2 };
    let dragging = false;
    let latest: Drag | null = null;
    const move = (moveEvent: PointerEvent) => {
      const pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragging && Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_START_PX) {
        return;
      }
      dragging = true;
      latest = withTarget({ source, fromList, offset, size: { width: tile.width, height: tile.height }, pointer });
      setDrag(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setDrag(null);
      if (!dragging) {
        onClick();
        return;
      }
      if (latest?.preview != null) {
        save(latest.preview);
        if (latest.target?.kind === 'remove') {
          onSelect(null);
        }
      }
    };
    const cancel = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  const pressResize = (item: GridItem) => (event: PointerEvent) => {
    event.stopPropagation();
    event.preventDefault();
    const screen = screenRef.current?.getBoundingClientRect();
    if (screen === undefined) {
      return;
    }
    const box = cellBox(m, item);
    let latest: Resize = { id: item.id, w: item.w, h: item.h, ok: true };
    const move = (moveEvent: PointerEvent) => {
      const w = Math.max(1, Math.round((moveEvent.clientX - screen.left - box.x) / m.cellW));
      const h = Math.max(1, Math.round((moveEvent.clientY - screen.top - box.y) / m.cellH));
      latest = { id: item.id, w, h, ok: resizeItem(layout.items, item.id, w, h, gridSize) !== null };
      setResize(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setResize(null);
      const next = latest.ok ? resizeItem(layout.items, item.id, latest.w, latest.h, gridSize) : null;
      if (next !== null && (latest.w !== item.w || latest.h !== item.h)) {
        save({ ...layout, items: next });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // --- What to draw ----------------------------------------------------------------------------------------------

  const target = drag?.target ?? null;
  // While a tile drags over a cell, the other tiles already stand where the drop puts them.
  const shown = target?.kind === 'cell' && drag?.preview != null ? drag.preview : layout;
  const draggedId = drag?.source.from === 'grid' ? drag.source.item.id : null;
  const draggedPackage = drag === null ? null : packageOf(drag.source);
  const draggedFromDock = drag?.source.from === 'dock' ? drag.source.packageName : null;
  const dock = draggedFromDock === null ? shown.dock : shown.dock.filter(name => name !== draggedFromDock);
  const selectedItem = selection?.kind === 'item' ? layout.items.find(item => item.id === selection.id) : undefined;
  const onGrid = packagesOn(layout.items);
  const needle = filter.trim().toLocaleLowerCase();
  const listed = installed.filter(name => needle === '' || labelOf(name).toLocaleLowerCase().includes(needle) || name.includes(needle));

  const slot = (box: { x: number; y: number; width: number; height: number }, className: string) => (
    <div class={className} style={{ left: `${box.x + 4}px`, top: `${box.y + 4}px`, width: `${box.width - 8}px`, height: `${box.height - 8}px` }} />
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
                data-tip={`${packageName}. Drag onto the grid, a folder or the dock.`}
                onPointerDown={press({ from: 'list', packageName }, true, () => undefined)}
              >
                <Icon app={app} size={28} shape={grid.iconShape} />
                <span class="app-name">{labelOf(packageName)}</span>
                {(onGrid.has(packageName) || layout.dock.includes(packageName)) && <span class="placed" aria-label="On this grid">●</span>}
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
            {shown.items.map(item => {
              const box = cellBox(m, item);
              const tile = item.tile;
              const selected = selection?.kind === 'item' && selection.id === item.id;
              return (
                <div
                  key={item.id}
                  class={`item${selected ? ' selected' : ''}${item.id === draggedId ? ' lifted' : ''}${target?.kind === 'merge' && target.itemId === item.id ? ' merge' : ''}`}
                  style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
                >
                  {tile.kind === 'app' ? (
                    (() => {
                      const icon = scaledIcon(m.iconSize, item.iconScale ?? 1, box.width, box.height, grid.showLabels);
                      return (
                        <div class="tile" data-tip={`${labelOf(tile.packageName)} · ${tile.packageName}`} onPointerDown={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}>
                          <Icon app={apps.get(tile.packageName)} size={icon.size} shape={grid.iconShape} />
                          {icon.label && <div class="label">{labelOf(tile.packageName)}</div>}
                        </div>
                      );
                    })()
                  ) : tile.kind === 'recents' ? (
                    <RecentsTile
                      w={item.w}
                      h={item.h}
                      entries={[]}
                      access
                      grid={grid}
                      iconSize={m.iconSize}
                      swipes=""
                      pressTile={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}
                      pressApp={() => press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}
                      pressAllow={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}
                    />
                  ) : tile.kind === 'widget' ? (
                    <div class="tile widget" data-tip="Widget. Click to edit its HTML on the right." onPointerDown={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}>
                      <WidgetFrame src={widgetFrameSrc(tile.widget)} title="Widget" />
                    </div>
                  ) : isIconTile(tile) ? (
                    (() => {
                      const icon = scaledIcon(m.iconSize, 1, box.width, box.height, grid.showLabels);
                      return (
                        <div class="tile" data-tip={`${tile.label} · ${tile.kind}`} onPointerDown={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}>
                          {/* The editor never gets shortcut icons or contact photos: the app icon or a letter shows. */}
                          <TileIcon tile={tile} apps={apps} size={icon.size} shape={grid.iconShape} privateImages={false} />
                          {icon.label && <div class="label">{tile.label}</div>}
                        </div>
                      );
                    })()
                  ) : (
                    <FolderTile
                      tile={tile}
                      w={item.w}
                      h={item.h}
                      apps={apps}
                      grid={grid}
                      iconSize={m.iconSize}
                      cellW={m.cellW}
                      cellH={m.cellH}
                      hidden={drag?.source.from === 'folder' && drag.source.folderId === item.id ? drag.source.packageName : null}
                      cover={coverApp(item.gestures)}
                      swipes=""
                      pressFolder={press({ from: 'grid', item }, false, () => onSelect({ kind: 'item', id: item.id }))}
                      pressApp={packageName => press({ from: 'folder', folderId: item.id, packageName }, false, () => onSelect({ kind: 'item', id: item.id }))}
                    />
                  )}
                </div>
              );
            })}

            {target?.kind === 'cell' && drag !== null && slot(cellBox(m, { col: target.col, row: target.row, ...sizeOf(drag.source) }), `drop-slot${drag.preview === null ? ' blocked' : ''}`)}
            {target?.kind === 'merge' &&
              (() => {
                const onto = layout.items.find(item => item.id === target.itemId);
                return onto === undefined ? null : slot(cellBox(m, onto), 'drop-slot merge');
              })()}

            {selectedItem !== undefined && !isIconTile(selectedItem.tile) && drag === null && (
              (() => {
                const box = cellBox(m, resize?.id === selectedItem.id ? { ...selectedItem, w: resize.w, h: resize.h } : selectedItem);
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

            {dotsBand > 0 && <PageDotsPreview panes={panes} currentId={paneId} bottom={BARS.bottom} />}

            {grid.dockEnabled && (
              <div class="dock" style={{ top: `${m.dockTop}px`, height: `${m.dockH}px` }}>
                {dock.map((packageName, index) => {
                  const shift = target?.kind === 'dock' && draggedPackage !== null && !dock.includes(draggedPackage) && index >= target.index ? 1 : 0;
                  const count = dock.length + (target?.kind === 'dock' && draggedPackage !== null && !dock.includes(draggedPackage) ? 1 : 0);
                  const selected = selection?.kind === 'dock' && selection.packageName === packageName;
                  return (
                    <div
                      key={packageName}
                      class={`dock-slot${selected ? ' selected' : ''}`}
                      style={{ left: `${dockSlotX(m, count, index + shift)}px`, width: `${m.cellW}px` }}
                      data-tip={`${labelOf(packageName)} in the dock`}
                      onPointerDown={press({ from: 'dock', packageName }, false, () => onSelect({ kind: 'dock', packageName }))}
                    >
                      <Icon app={apps.get(packageName)} size={scaledIcon(m.iconSize, data.dockIconScales[packageName] ?? 1, m.cellW, m.dockH, false).size} shape={grid.iconShape} />
                    </div>
                  );
                })}
                {target?.kind === 'dock' && drag?.preview === null && (
                  <div class="dock-full">{draggedPackage !== null && layout.dock.includes(draggedPackage) && drag.source.from !== 'dock' ? 'In the dock already' : 'Dock full'}</div>
                )}
              </div>
            )}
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
          {draggedPackage !== null ? (
            <Icon app={apps.get(draggedPackage)} size={m.iconSize * 1.08} shape={grid.iconShape} />
          ) : (
            <div class="folder-box" style={{ width: `${drag.size.width - 12}px`, height: `${drag.size.height - 12}px`, borderRadius: '24px' }} />
          )}
        </div>
      )}
    </div>
  );
}

/** The page dots as the phone draws them (PageDotsView.kt): launcher panes round, websites square, the shown pane bright. */
function PageDotsPreview({ panes, currentId, bottom }: { panes: ReadonlyArray<PaneSpec>; currentId: string; bottom: number }) {
  const xs = panes.map(pane => pane.at.x);
  const ys = panes.map(pane => pane.at.y);
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const step = 6 + 5;
  return (
    <div class="page-dots" style={{ bottom: `${bottom + 6}px`, width: `${(Math.max(...xs) - minX) * step + 6}px`, height: `${(maxY - Math.min(...ys)) * step + 6}px` }}>
      {panes.map(pane => (
        <span
          key={pane.id}
          class={`${isLauncherPane(pane) ? 'round' : ''}${pane.id === currentId ? ' current' : ''}`}
          style={{ left: `${(pane.at.x - minX) * step}px`, top: `${(maxY - pane.at.y) * step}px` }}
        />
      ))}
    </div>
  );
}
