/**
 * Taps, long presses and drags on launcher tiles. One press runs at a time.
 *
 * - A press that lifts before `LONG_PRESS_MS` without moving is a tap.
 * - A press that holds still for `LONG_PRESS_MS` is a long press. From then on the page blocks the browser's own
 *   scrolling, so the next moves belong to the drag. Moving more than `DRAG_PX` starts the drag.
 * - A press that moves before the long press is a swipe: the page scrolls, or the launcher turns the page (the browser
 *   then sends `pointercancel`). With `onSwipe`, a move up or down of `SWIPE_PX` is a swipe of the tile. The tile
 *   must carry `data-florb-swipe` with those directions, so the launcher leaves that swipe to the page.
 *
 * Drag moves reach the handler once per frame, with the newest finger position.
 */

export const LONG_PRESS_MS = 350;
const MOVE_PX = 10;
const DRAG_PX = 8;
const SWIPE_PX = 28;

export type Point = { readonly x: number; readonly y: number };

export type PressHandlers = {
  readonly onTap?: (at: Point) => void;
  /** Returns false when the press has nothing to drag: then no drag starts. */
  readonly onLongPress?: (at: Point) => boolean | void;
  readonly onDragStart?: (start: Point, now: Point) => void;
  readonly onDragMove?: (now: Point) => void;
  /** `cancelled`: the system took the touch, for example the screen turned off. */
  readonly onDragEnd?: (now: Point, cancelled: boolean) => void;
  /** The finger lifted after a long press, without a drag. */
  readonly onRelease?: () => void;
  /** A quick move up or down before the long press. */
  readonly onSwipe?: (direction: 'up' | 'down') => void;
};

type Phase = 'down' | 'long' | 'drag';

type Active = {
  readonly pointerId: number;
  readonly element: HTMLElement;
  readonly handlers: PressHandlers;
  readonly start: Point;
  phase: Phase;
  canDrag: boolean;
  longAt: Point;
  timer: number;
  frame: number;
  latest: Point;
};

let active: Active | null = null;

/** Blocks the browser's own scrolling while a press is past its long press. */
function blockScroll(event: TouchEvent): void {
  if (active !== null && active.phase !== 'down' && event.cancelable) {
    event.preventDefault();
  }
}

function clear(): void {
  if (active === null) {
    return;
  }
  active.element.removeEventListener('touchmove', blockScroll);
  clearTimeout(active.timer);
  cancelAnimationFrame(active.frame);
  active.element.classList.remove('pressed');
  active = null;
}

/**
 * Ends the press that runs now; a drag ends as cancelled, so its tile shows again. For a press whose finger the page
 * lost: Home, the pane off screen, or a new press while the old one never got its pointerup.
 */
export function cancelPress(): void {
  const current = active;
  clear();
  if (current?.phase === 'drag') {
    current.handlers.onDragEnd?.(current.latest, true);
  }
}

function onMove(event: PointerEvent): void {
  const current = active;
  if (current === null || event.pointerId !== current.pointerId) {
    return;
  }
  const now = { x: event.clientX, y: event.clientY };
  current.latest = now;
  if (current.phase === 'down') {
    const dx = now.x - current.start.x;
    const dy = now.y - current.start.y;
    const onSwipe = current.handlers.onSwipe;
    if (onSwipe !== undefined && Math.abs(dy) >= Math.abs(dx) * 1.2) {
      if (Math.abs(dy) > SWIPE_PX) {
        clear();
        onSwipe(dy < 0 ? 'up' : 'down');
      }
      return;
    }
    if (Math.hypot(dx, dy) > MOVE_PX) {
      clear();
    }
    return;
  }
  if (current.phase === 'long') {
    if (current.canDrag && Math.hypot(now.x - current.longAt.x, now.y - current.longAt.y) > DRAG_PX) {
      current.phase = 'drag';
      current.element.classList.remove('pressed');
      current.handlers.onDragStart?.(current.longAt, now);
    }
    return;
  }
  if (current.frame === 0) {
    current.frame = requestAnimationFrame(() => {
      current.frame = 0;
      if (active === current) {
        current.handlers.onDragMove?.(current.latest);
      }
    });
  }
}

function onUp(event: PointerEvent): void {
  const current = active;
  if (current === null || event.pointerId !== current.pointerId) {
    return;
  }
  const now = { x: event.clientX, y: event.clientY };
  const { phase, handlers } = current;
  clear();
  if (phase === 'drag') {
    handlers.onDragEnd?.(now, false);
  } else if (phase === 'down') {
    handlers.onTap?.(now);
  } else {
    handlers.onRelease?.();
  }
}

function onCancel(event: PointerEvent): void {
  const current = active;
  if (current === null || event.pointerId !== current.pointerId) {
    return;
  }
  const { phase, handlers, latest } = current;
  clear();
  if (phase === 'drag') {
    handlers.onDragEnd?.(latest, true);
  } else if (phase === 'long') {
    handlers.onRelease?.();
  }
}

addEventListener('pointermove', onMove, { passive: true });
addEventListener('pointerup', onUp);
addEventListener('pointercancel', onCancel);
// After a long press the moves belong to the drag: no scrolling, so the browser never cancels the pointer. Touch
// events keep going to the element that the finger first touched, also when it left the page, so the pressed
// element gets the same listener (press()).
addEventListener('touchmove', blockScroll, { passive: false });
addEventListener('contextmenu', event => event.preventDefault());

/** Starts a press on `element`. Call it from `onPointerDown`. The press stops here: outer tiles do not see it. */
export function press(event: PointerEvent, handlers: PressHandlers): void {
  event.stopPropagation();
  if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) {
    return;
  }
  cancelPress();
  const element = event.currentTarget;
  if (!(element instanceof HTMLElement)) {
    throw new TypeError('A press needs an element');
  }
  const start = { x: event.clientX, y: event.clientY };
  element.classList.add('pressed');
  element.addEventListener('touchmove', blockScroll, { passive: false });
  const current: Active = {
    pointerId: event.pointerId,
    element,
    handlers,
    start,
    phase: 'down',
    canDrag: false,
    longAt: start,
    timer: 0,
    frame: 0,
    latest: start,
  };
  current.timer = window.setTimeout(() => {
    if (active !== current) {
      return;
    }
    current.phase = 'long';
    current.longAt = current.latest;
    current.canDrag = handlers.onLongPress?.(current.latest) !== false && handlers.onDragStart !== undefined;
    element.classList.remove('pressed');
  }, LONG_PRESS_MS);
  active = current;
}

/** True while a press is past its long press (a menu or a drag). */
export function pressHeld(): boolean {
  return active !== null && active.phase !== 'down';
}
