/**
 * Taps, long presses and drags on launcher tiles. One press runs at a time.
 *
 * - A press that lifts before `LONG_PRESS_MS` without moving is a tap.
 * - A press that holds still for `LONG_PRESS_MS` is a long press. From then on, until the press ends in any way, the
 *   page blocks the browser's own scrolling and holds the pager, so the next moves belong to the drag. Moving more than
 *   `DRAG_PX` starts the drag.
 * - A press that moves before the long press is a swipe: the page scrolls, or the launcher turns the page (the browser
 *   then sends `pointercancel`). With `onSwipe`, a move up or down of `SWIPE_PX` is a swipe of the tile. The tile
 *   must carry `data-florb-swipe` with those directions, so the launcher leaves that swipe to the page.
 *
 * Drag moves reach the handler once per frame, with the newest finger position. A press that ends without its
 * pointerup (the system took the touch, Home, the page left the screen, a new press) ends as cancelled.
 *
 * A keyboard and TalkBack send no finger: their click on a button (or an element with `role="button"`) is a tap.
 */
import { onCommand } from './store';
import { holdPager } from './ui/layers';

export const LONG_PRESS_MS = 350;
const MOVE_PX = 10;
const DRAG_PX = 8;
const SWIPE_PX = 28;

export type Point = { readonly x: number; readonly y: number };

export type PressHandlers = {
  readonly onTap?: (at: Point) => void;
  /**
   * Returns false when the press has nothing to drag: then no drag starts. Returns null when the press belongs to
   * someone else (a pane in a portal): the press ends, and the pager does not hold.
   */
  readonly onLongPress?: (at: Point) => boolean | null | void;
  readonly onDragStart?: (start: Point, now: Point) => void;
  readonly onDragMove?: (now: Point) => void;
  /** `cancelled`: the press ended without a drop. */
  readonly onDragEnd?: (now: Point, cancelled: boolean) => void;
  /** The press ended after a long press, without a drag. */
  readonly onRelease?: () => void;
  /** A quick move up or down before the long press. */
  readonly onSwipe?: (direction: 'up' | 'down') => void;
};

type Active = {
  readonly pointerId: number;
  readonly element: HTMLElement;
  readonly handlers: PressHandlers;
  readonly start: Point;
  phase: 'down' | 'long' | 'drag';
  /** The finger moved too far for a tap or a long press; the press waits only for a swipe. */
  moved: boolean;
  canDrag: boolean;
  longAt: Point;
  timer: number;
  frame: number;
  latest: Point;
};

let active: Active | null = null;

const pointOf = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });

/** Blocks the browser's own scrolling while a press is past its long press. */
function blockScroll(event: TouchEvent): void {
  if (active !== null && active.phase !== 'down' && event.cancelable) {
    event.preventDefault();
  }
}

/** Ends the press. `lifted`: where the finger lifted; null for a press that ends without a drop. */
function end(lifted: Point | null): void {
  const current = active;
  if (current === null) {
    return;
  }
  active = null;
  current.element.removeEventListener('touchmove', blockScroll);
  clearTimeout(current.timer);
  cancelAnimationFrame(current.frame);
  current.element.classList.remove('pressed');
  holdPager('press', false);
  const { handlers, phase, moved, latest } = current;
  if (phase === 'drag') {
    handlers.onDragEnd?.(lifted ?? latest, lifted === null);
  } else if (phase === 'long') {
    handlers.onRelease?.();
  } else if (lifted !== null && !moved) {
    handlers.onTap?.(lifted);
  }
}

/** Ends the press that runs now, for example because Home closes what is open. */
export function cancelPress(): void {
  end(null);
}

function onMove(event: PointerEvent): void {
  const current = active;
  if (current === null || event.pointerId !== current.pointerId) {
    return;
  }
  const now = pointOf(event);
  current.latest = now;
  if (current.phase === 'down') {
    const dx = now.x - current.start.x;
    const dy = now.y - current.start.y;
    if (Math.hypot(dx, dy) <= MOVE_PX) {
      return;
    }
    const { onSwipe } = current.handlers;
    if (onSwipe === undefined || Math.abs(dy) < Math.abs(dx) * 1.2) {
      cancelPress();
      return;
    }
    current.moved = true;
    clearTimeout(current.timer);
    if (Math.abs(dy) > SWIPE_PX) {
      cancelPress();
      onSwipe(dy < 0 ? 'up' : 'down');
    }
    return;
  }
  if (current.phase === 'long') {
    if (current.canDrag && Math.hypot(now.x - current.longAt.x, now.y - current.longAt.y) > DRAG_PX) {
      current.phase = 'drag';
      current.handlers.onDragStart?.(current.longAt, now);
    }
    return;
  }
  if (current.frame === 0) {
    current.frame = requestAnimationFrame(() => {
      current.frame = 0;
      current.handlers.onDragMove?.(current.latest);
    });
  }
}

addEventListener('pointermove', onMove, { passive: true });
addEventListener('pointerup', event => {
  if (event.pointerId === active?.pointerId) {
    end(pointOf(event));
  }
});
addEventListener('pointercancel', event => {
  if (event.pointerId === active?.pointerId) {
    cancelPress();
  }
});
// After a long press the moves belong to the drag: no scrolling, so the browser never cancels the pointer. Touch
// events keep going to the element that the finger first touched, also when it left the page, so the pressed
// element gets the same listener (press()).
addEventListener('touchmove', blockScroll, { passive: false });
addEventListener('contextmenu', event => event.preventDefault());
onCommand(command => {
  if (command.type === 'home' || command.type === 'hidden') {
    cancelPress();
  }
});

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
  const start = pointOf(event);
  element.classList.add('pressed');
  element.addEventListener('touchmove', blockScroll, { passive: false });
  const current: Active = { pointerId: event.pointerId, element, handlers, start, phase: 'down', moved: false, canDrag: false, longAt: start, timer: 0, frame: 0, latest: start };
  current.timer = window.setTimeout(() => {
    const { onLongPress, onDragStart } = handlers;
    if (onLongPress === undefined) {
      // A slow tap is a tap.
      return;
    }
    current.phase = 'long';
    current.longAt = current.latest;
    const drags = onLongPress(current.latest);
    // The handler may have ended the press.
    if (active !== current) {
      return;
    }
    if (drags === null) {
      cancelPress();
      return;
    }
    current.canDrag = drags !== false && onDragStart !== undefined;
    element.classList.remove('pressed');
    holdPager('press', true);
  }, LONG_PRESS_MS);
  active = current;
}

/** The `onPointerDown` of an element that only takes a tap. */
export function onTap(run: () => void): (event: PointerEvent) => void {
  return event => press(event, { onTap: run });
}

/**
 * Follows the finger of `event` from the first move, for handles and row swipes: `follow` at each move, then `onEnd`
 * once, with false when the touch ended without a lift.
 */
export function followPointer(event: PointerEvent, follow: (now: Point) => void, onEnd: (lifted: boolean) => void): () => void {
  const stop = new AbortController();
  const finish = (lifted: boolean) => {
    if (!stop.signal.aborted) {
      stop.abort();
      offCommand();
      onEnd(lifted);
    }
  };
  const own = (run: (now: Point) => void) => (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) {
      run(pointOf(next));
    }
  };
  const offCommand = onCommand(command => {
    if (command.type === 'home' || command.type === 'hidden') {
      finish(false);
    }
  });
  addEventListener('pointermove', own(follow), { passive: true, signal: stop.signal });
  addEventListener('pointerup', own(() => finish(true)), { signal: stop.signal });
  addEventListener('pointercancel', own(() => finish(false)), { signal: stop.signal });
  return () => finish(false);
}

// --- Without a finger -------------------------------------------------------------------------------------------

/** A pointer id that no finger or mouse has. */
const NO_FINGER = -7;
let lastFinger = 0;

/** A tap on the middle of `element`, for a click that came without a pointer. */
function tapWithoutFinger(element: Element): void {
  const { x, y, width, height } = element.getBoundingClientRect();
  const init: PointerEventInit = { bubbles: true, cancelable: true, isPrimary: true, pointerId: NO_FINGER, clientX: x + width / 2, clientY: y + height / 2 };
  element.dispatchEvent(new PointerEvent('pointerdown', init));
  element.dispatchEvent(new PointerEvent('pointerup', init));
}

addEventListener('pointerdown', event => {
  if (event.pointerId !== NO_FINGER) {
    lastFinger = event.timeStamp;
  }
}, { capture: true });
addEventListener('click', event => {
  // A click after a finger has a count (`detail`). One without can also follow pointer events of its own.
  if (event.detail === 0 && event.isTrusted && event.timeStamp - lastFinger > LONG_PRESS_MS && event.target instanceof Element && !(event.target instanceof HTMLInputElement)) {
    tapWithoutFinger(event.target);
  }
});
addEventListener('keydown', event => {
  const target = event.target;
  if ((event.key === 'Enter' || event.key === ' ') && target instanceof HTMLElement && target.tabIndex === 0 && !(target instanceof HTMLButtonElement || target instanceof HTMLInputElement)) {
    event.preventDefault();
    tapWithoutFinger(target);
  }
});
