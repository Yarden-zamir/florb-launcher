/**
 * The layers of a launcher page: menus, sheets, the open folder, search. Each one calls `useLayer` with the way to
 * close it, and from then on Back closes the layer that opened last (README R12) and the pager holds still under it.
 * `Sheet` and `Menu` do this themselves, so a new sheet needs nothing.
 */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { call, onCommand } from '../store';

type Layer = { order: number; close: () => void; holds: boolean };

const layers = new Set<Layer>();
/** What else holds the pager: a press past its long press (press.ts), a drag that another page handed over. */
const holders = new Set<string>();
let opened = 0;
let told = { open: false, hold: false };
let telling = false;

/** Tells the launcher once per change, after all layers of one render came and went. */
function tell(): void {
  if (telling) {
    return;
  }
  telling = true;
  queueMicrotask(() => {
    telling = false;
    const now = { open: layers.size > 0, hold: holders.size > 0 || [...layers].some(layer => layer.holds) };
    if (now.hold !== told.hold) {
      call({ type: 'holdPager', hold: now.hold });
    }
    if (now.open !== told.open) {
      call({ type: 'backLayer', open: now.open });
    }
    told = now;
  });
}

/** The pager leaves the moves to the page while `on`. */
export function holdPager(who: string, on: boolean): void {
  if (on) {
    holders.add(who);
  } else {
    holders.delete(who);
  }
  tell();
}

/**
 * A layer that is open while the component shows, or while `open`. Back runs the `close` of the last render. `holds`:
 * the pager holds still under it; a menu lets a swipe turn the page.
 */
export function useLayer(close: () => void, { open = true, holds = true }: { readonly open?: boolean; readonly holds?: boolean } = {}): void {
  const layer = useRef<Layer>({ order: 0, close, holds });
  // The order comes from the render: a parent that shows in the same render as its child is under it.
  if (open && layer.current.order === 0) {
    layer.current.order = ++opened;
  } else if (!open) {
    layer.current.order = 0;
  }
  layer.current.close = close;
  layer.current.holds = holds;
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const own = layer.current;
    layers.add(own);
    tell();
    return () => {
      layers.delete(own);
      tell();
    };
  }, [open, holds]);
}

/** True while something is open that Back closes. */
export function layersOpen(): boolean {
  return layers.size > 0;
}

/** The start of a page in the pager: a page that loads again has no layer, whatever the one before it said. */
export function useFreshLayers(): void {
  useEffect(() => {
    call({ type: 'holdPager', hold: told.hold });
    call({ type: 'backLayer', open: told.open });
  }, []);
}

onCommand(command => {
  if (command.type === 'back') {
    const [first, ...rest] = layers;
    // With no layer the launcher keeps Back for itself; an event that is late closes nothing.
    if (first !== undefined) {
      rest.reduce((top, layer) => (layer.order > top.order ? layer : top), first).close();
    }
  }
});
