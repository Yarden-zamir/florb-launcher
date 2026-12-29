/**
 * The drag of a tile over the grid, the dock and the open folder (README R6, R23, R24, R51, R58), also one that the app
 * list handed over (R87). `drop.ts` has the rules of a drop; this hook finds the target under the finger and keeps what
 * shows: the ghost, the drop place and the preview of the layout.
 */
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type StateUpdater } from 'preact/hooks';
import { ICON_SELECTOR, tileName } from '../data';
import { applyDrop, iconTileOf, packageOf, type DragSource, type DropTarget, type Layout } from '../drop';
import { rectOf } from '../dom';
import { isFolder, newId, type IconTile } from '../model';
import { cancelPress, type Point } from '../press';
import { call, getState, notify, onCarry, onCommand } from '../store';
import { holdPager } from '../ui/layers';
import type { GridNow, Overlay } from './gridNow';
import { cellBox, iconRadius, tileShape, translate, type Box, type Shape } from './metrics';
import { insideOverlay, overlayEdge, overlayIndex, overlayRows, type Edge } from './overlayGeometry';
import { gridTarget } from './target';

/** A drop target of the grid page: the layout targets, and the two drop zones that act on the app instead. */
type Target = DropTarget | { readonly kind: 'info' } | { readonly kind: 'uninstall' };

/** The open folder that takes the drop (README R24, R58). */
type InFolder = {
  readonly id: string;
  /**
   * The finger was inside the open folder: from then on, a move out of it leaves the folder. A folder that opens under
   * a drag (README R58) can open away from the finger; until the finger comes in, it stays open.
   */
  readonly entered: boolean;
};

export type Drag = {
  readonly source: DragSource;
  /** Where the finger held the tile, from the tile's top left corner. */
  readonly offset: Point;
  /** What the ghost shows, at its place when it was picked up (`tileShape`), and where the finger holds it. */
  readonly ghost: Shape;
  readonly ghostOffset: Point;
  /**
   * The open folder that takes the drop: the drag started in it, or it opened under the drag. Null on the grid: an open
   * folder or recent apps fade out, and close when the drag ends.
   */
  readonly inFolder: InFolder | null;
  readonly target: Target | null;
  /** The layout after a drop on `target`; null when the drop is not possible there. */
  readonly preview: Layout | null;
  /** Tiles make room only after the finger rests on a place for a moment, so a passing drag moves nothing. */
  readonly settled: boolean;
};

const DWELL_MS = 220;
/** A drag that rests this long at a side edge of the open folder turns its page, and again after each such rest. */
const PAGE_TURN_MS = 500;

/** A timer that starts again on each `set`, and that `clear` stops. */
function useTimer() {
  const timer = useRef(0);
  const own = useRef({
    set: (run: () => void, ms: number) => {
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        run();
      }, ms);
    },
    clear: () => {
      clearTimeout(timer.current);
      timer.current = 0;
    },
    waits: () => timer.current !== 0,
  });
  useEffect(() => own.current.clear, []);
  return own.current;
}

/**
 * The box of `inner` without the press effect of `element`: the long press ends the press scale with a transition, so
 * the drag measures the tile at its resting size.
 */
function settledRect(element: HTMLElement, inner: Element): Box {
  const transition = element.style.transition;
  element.style.transition = 'none';
  const box = rectOf(inner);
  element.style.transition = transition;
  return box;
}

const keyOf = (target: Target | null) => JSON.stringify(target);

export function useGridDrag({
  live,
  setOverlay,
  closeAll,
  closeMenu,
  save,
  saveWithUndo,
}: {
  live: { current: GridNow };
  setOverlay: Dispatch<StateUpdater<Overlay | null>>;
  closeAll: () => void;
  closeMenu: () => void;
  save: (next: Layout) => void;
  saveWithUndo: (next: Layout, what: string) => void;
}) {
  const [drag, setDragState] = useState<Drag | null>(null);
  /** The tile that just landed: it shows at its new place at once, without sliding there. */
  const [landed, setLanded] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  /** Where the finger of the drag is now: a page turn finds the place under it after the page moves. */
  const dragAt = useRef<Point>({ x: 0, y: 0 });
  const dwell = useTimer();
  const pageTurn = useTimer();
  /** Runs out while a drag rests on a folder: the folder opens under it (README R58). */
  const spring = useTimer();

  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };
  const itemOf = (itemId: string | undefined) => live.current.layout.items.find(item => item.id === itemId);

  const placeGhost = () => {
    const current = dragRef.current;
    if (current !== null && ghostRef.current !== null) {
      ghostRef.current.style.transform = translate(dragAt.current.x - current.ghostOffset.x, dragAt.current.y - current.ghostOffset.y);
    }
  };

  const dragging = drag !== null;
  // The ghost follows the finger outside of rendering; place it once when it appears.
  useLayoutEffect(() => {
    placeGhost();
    holdPager('drag', dragging);
  }, [dragging]);
  useEffect(() => () => holdPager('drag', false), []);

  useEffect(() => {
    if (landed === null) {
      return;
    }
    const frame = requestAnimationFrame(() => setLanded(null));
    return () => cancelAnimationFrame(frame);
  }, [landed]);

  /**
   * The tile count of the open folder that takes the drop, with the dragged tile in it: the open folder shows them all
   * while the drag is inside. 0 when the drag is not inside an open folder, or the folder is gone.
   */
  const overlayCount = (current: Drag): number => {
    const folder = itemOf(current.inFolder?.id);
    if (folder?.tile.kind === 'dynamic') {
      // An open dynamic folder shows its apps; a drop pins the app, at no place (README R70).
      return Math.max(1, live.current.dynamicSlots.get(folder.id)?.length ?? 0);
    }
    if (folder?.tile.kind !== 'folder') {
      return 0;
    }
    const own = current.source.from === 'folder' && current.source.folderId === folder.id;
    return folder.tile.tiles.length + (own ? 0 : 1);
  };

  const pageNow = () => live.current.overlay?.page ?? 0;

  /** The open folder that takes the drop after a move to `at`: a finger that came in and goes out leaves it. */
  const folderAfterMove = (at: Point, current: Drag): InFolder | null => {
    const inFolder = current.inFolder;
    const count = overlayCount(current);
    if (inFolder === null || count === 0) {
      return null;
    }
    const { geometry } = live.current;
    if (insideOverlay(geometry, overlayRows(geometry, count, pageNow()), at.x, at.y)) {
      return inFolder.entered ? inFolder : { ...inFolder, entered: true };
    }
    return inFolder.entered ? null : inFolder;
  };

  /** Shows `overlay` now: the next render sets the same value in `live`, and the drag goes on in it before that. */
  const showOverlay = (overlay: Overlay) => {
    setOverlay(overlay);
    live.current = { ...live.current, overlay };
  };

  /** Turns the open folder's page while the finger rests at its side edge, one page per `PAGE_TURN_MS`. */
  const watchEdge = () => {
    const current = dragRef.current;
    const count = current === null ? 0 : overlayCount(current);
    const edgeNow = (): Edge => (count <= live.current.geometry.perPage ? 0 : overlayEdge(live.current.geometry, dragAt.current.x, dragAt.current.y));
    const edge = edgeNow();
    if (edge === 0) {
      pageTurn.clear();
      return;
    }
    if (pageTurn.waits()) {
      return;
    }
    pageTurn.set(() => {
      const latest = dragRef.current;
      const { geometry, overlay } = live.current;
      if (latest === null || overlay === null || overlayCount(latest) !== count || edgeNow() !== edge) {
        return;
      }
      const next = Math.max(0, Math.min(Math.ceil(count / geometry.perPage) - 1, overlay.page + edge));
      if (next !== overlay.page) {
        showOverlay({ ...overlay, page: next });
        // The place under the resting finger is on the new page now.
        retarget(dragAt.current, latest);
      }
      watchEdge();
    }, PAGE_TURN_MS);
  };

  const findTarget = (at: Point, current: Drag): Target | null => {
    const { m, layout, data, geometry } = live.current;
    const count = overlayCount(current);
    if (current.inFolder !== null && count > 0) {
      // Outside a folder that the finger has not entered yet, the place nearest to the finger.
      return { kind: 'folder', folderId: current.inFolder.id, index: overlayIndex(geometry, pageNow(), count, at.x, at.y) };
    }
    if (at.y < m.zoneH) {
      const third = packageOf(current.source) === null ? 0 : Math.floor((at.x * 3) / m.width);
      return { kind: third <= 0 ? 'remove' : third === 1 ? 'info' : 'uninstall' };
    }
    return gridTarget(m, layout, data.grid, current.source, current.offset, at);
  };

  const previewFor = (target: Target | null, current: Drag): Layout | null => {
    if (target === null || target.kind === 'info' || target.kind === 'uninstall') {
      return null;
    }
    const { layout, gridSize, data } = live.current;
    return applyDrop(layout, current.source, target, gridSize, data.grid.columns, data.grid.allowOverlap);
  };

  /** True when the drop moves tiles other than the dragged one: those wait for the finger to rest. */
  const movesOthers = (preview: Layout | null, current: Drag): boolean => {
    const draggedId = current.source.from === 'grid' ? current.source.item.id : null;
    return (preview?.items ?? []).some(item => {
      const old = itemOf(item.id);
      return old !== undefined && item.id !== draggedId && (old.col !== item.col || old.row !== item.row);
    });
  };

  /** Opens the folder under the resting drag: the drag goes on inside it, on its first page. */
  const springOpen = (folderId: string) => {
    const latest = dragRef.current;
    if (latest === null || latest.target?.kind !== 'merge' || latest.target.itemId !== folderId) {
      return;
    }
    call({ type: 'haptic', kind: 'tick' });
    closeMenu();
    showOverlay({ folderId, page: 0 });
    const opened: Drag = { ...latest, inFolder: { id: folderId, entered: false } };
    retarget(dragAt.current, { ...opened, inFolder: folderAfterMove(dragAt.current, opened) });
  };

  const retarget = (at: Point, current: Drag) => {
    const inFolder = folderAfterMove(at, current);
    const next = inFolder === current.inFolder ? current : { ...current, inFolder };
    const target = findTarget(at, next);
    const changed = keyOf(target) !== keyOf(current.target);
    if (!changed && next === current) {
      return;
    }
    if (changed) {
      // A drag that passes over a folder opens nothing: the time starts again on each new target.
      spring.clear();
      const onto = target?.kind === 'merge' ? itemOf(target.itemId) : undefined;
      if (onto !== undefined && isFolder(onto.tile)) {
        spring.set(() => springOpen(onto.id), live.current.data.grid.folderOpenDelay);
      }
    }
    const preview = previewFor(target, next);
    const waits = target?.kind === 'cell' && movesOthers(preview, next);
    if (target?.kind === 'merge' || target?.kind === 'dock') {
      call({ type: 'haptic', kind: 'tick' });
    }
    dwell.clear();
    setDrag({ ...next, target, preview, settled: !waits });
    if (waits) {
      dwell.set(() => {
        const latest = dragRef.current;
        if (latest !== null && keyOf(latest.target) === keyOf(target)) {
          setDrag({ ...latest, settled: true });
        }
      }, DWELL_MS);
    }
  };

  /** `box`: where the tile sat at pick-up. `ghost`: what the ghost shows there (`tileShape`). */
  const begin = (source: DragSource, box: Box, ghost: Shape, start: Point, now: Point) => {
    const inFolder = source.from === 'folder' && live.current.overlay?.folderId === source.folderId ? { id: source.folderId, entered: true } : null;
    dragAt.current = now;
    closeMenu();
    const first: Drag = {
      source,
      offset: { x: start.x - box.x, y: start.y - box.y },
      ghost,
      ghostOffset: { x: start.x - ghost.x, y: start.y - ghost.y },
      inFolder,
      target: null,
      preview: null,
      settled: true,
    };
    setDrag(first);
    retarget(now, first);
  };

  const start = (source: DragSource, element: HTMLElement, from: Point, now: Point) => {
    const { m, data } = live.current;
    if (source.from === 'grid') {
      const box = cellBox(m, source.item);
      begin(source, box, tileShape(m, data.grid, box, source.item.tile, source.item.iconScale ?? 1), from, now);
      return;
    }
    // Outside the grid the icon is measured.
    const icon = settledRect(element, element.querySelector(ICON_SELECTOR) ?? element);
    begin(source, settledRect(element, element), { ...icon, radius: iconRadius(source.entry.tile, data.grid.iconShape, icon.width) }, from, now);
  };

  const move = (now: Point) => {
    const current = dragRef.current;
    if (current === null) {
      return;
    }
    dragAt.current = now;
    placeGhost();
    retarget(now, current);
    watchEdge();
  };

  const end = (now: Point, cancelled: boolean) => {
    const current = dragRef.current;
    dwell.clear();
    pageTurn.clear();
    spring.clear();
    setDrag(null);
    if (current === null) {
      return;
    }
    const inFolder = folderAfterMove(now, current);
    if (inFolder === null) {
      // An open folder that the drag left, or the open recent apps (they take no drop), faded out (`leaving`): they close now.
      setOverlay(null);
    }
    if (!cancelled) {
      drop(findTarget(now, { ...current, inFolder }), current);
    }
  };

  const drop = (target: Target | null, current: Drag) => {
    if (target === null) {
      return;
    }
    const { layout, apps } = live.current;
    const packageName = packageOf(current.source);
    if (target.kind === 'info' || target.kind === 'uninstall') {
      if (packageName !== null) {
        call({ type: target.kind === 'info' ? 'appInfo' : 'uninstall', packageName });
      }
      return;
    }
    const next = previewFor(target, current);
    const onto = itemOf(target.kind === 'merge' ? target.itemId : target.kind === 'folder' ? target.folderId : undefined)?.tile;
    if (next === null) {
      if (onto?.kind === 'dynamic') {
        notify(`Only apps pin to ${onto.name}. It fills itself by its rules.`);
      }
      return;
    }
    call({ type: 'haptic', kind: 'drop' });
    if (current.source.from === 'grid') {
      setLanded(current.source.item.id);
    }
    if (next === layout) {
      return;
    }
    const tile = current.source.from === 'grid' ? current.source.item.tile : iconTileOf(current.source);
    const name = tile === null ? 'tile' : tileName(tile, getState(), apps);
    if (onto?.kind === 'dynamic') {
      notify(`Pinned ${name} in ${onto.name}.`);
    }
    if (target.kind === 'remove') {
      saveWithUndo(next, name);
    } else {
      save(next);
    }
  };

  /**
   * An app from the app list: a new tile of one cell, like a drag from a list on this page. The ghost sits centred under
   * the finger, at the size of a grid icon. On a locked grid no drag starts (the app list checks that first).
   */
  const startCarry = (packageName: string, at: Point) => {
    const { m, data, locked } = live.current;
    if (locked) {
      return;
    }
    cancelPress();
    closeAll();
    const tile: IconTile = { kind: 'app', packageName };
    const cell = cellBox(m, { col: 0, row: 0, w: 1, h: 1 });
    const box = { ...cell, x: at.x - cell.width / 2, y: at.y - cell.height / 2 };
    const icon = tileShape(m, data.grid, box, tile);
    // The icon's centre under the finger: the label line under it moves the icon up in its cell.
    begin({ from: 'list', entry: { id: newId('app'), tile } }, box, { ...icon, x: at.x - icon.width / 2, y: at.y - icon.height / 2 }, at, at);
  };

  const carry = useRef({ startCarry, move, end });
  carry.current = { startCarry, move, end };
  useEffect(() => {
    // The phone sends each move of the finger; the drag takes the newest one once per frame, like press.ts.
    let frame = 0;
    let latest: Point = { x: 0, y: 0 };
    const stopFrame = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const offCarry = onCarry(event => {
      if (event.phase === 'cancel') {
        stopFrame();
        carry.current.end(latest, true);
        return;
      }
      latest = { x: event.x, y: event.y };
      if (event.phase === 'start') {
        carry.current.startCarry(event.packageName, latest);
      } else if (event.phase === 'end') {
        stopFrame();
        carry.current.end(latest, false);
      } else if (frame === 0) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          carry.current.move(latest);
        });
      }
    });
    // The page left the screen: no event ends a carried drag any more.
    const offCommand = onCommand(command => {
      if (command.type === 'hidden' && dragRef.current !== null) {
        stopFrame();
        carry.current.end(latest, true);
      }
    });
    return () => {
      stopFrame();
      offCarry();
      offCommand();
    };
  }, []);

  /** The drag part of a press (press.ts). */
  const handlers = (source: DragSource, element: HTMLElement) => ({
    onDragStart: (from: Point, now: Point) => start(source, element, from, now),
    onDragMove: move,
    onDragEnd: end,
  });

  return { drag, landed, ghostRef, handlers };
}
