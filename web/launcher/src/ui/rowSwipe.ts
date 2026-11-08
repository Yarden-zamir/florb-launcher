/**
 * Swipe actions of search rows (README R66), like the Gmail and Phone apps: the row slides with the finger and shows
 * the action under it; a release past the threshold runs the action, else the row slides back.
 *
 * The rows have `touch-action: pan-y`, so the browser keeps vertical scrolling: when it scrolls, it sends
 * `pointercancel` and the swipe stops. A move that is first mostly vertical never becomes a swipe. A move of more than
 * the tap distance ends the row's tap (press.ts), so a swipe never also opens the row.
 */
import { call } from '../store';

/** The finger directions: `right` is a move to the right. */
export type SwipeSide = 'right' | 'left';

/** Pixels before a move counts as a swipe; more than press.ts `MOVE_PX`, so the tap ends first. */
const START_PX = 12;
/** A swipe runs past this share of the row width, at most `RUN_PX`. */
const RUN_SHARE = 0.35;
const RUN_PX = 120;

/** The distance at which a swipe on a row of this width runs. */
export function runDistance(width: number): number {
  return Math.min(RUN_PX, width * RUN_SHARE);
}

/**
 * Follows one pointer from `event` on `row`. `sides`: the directions that have an action. `body`: the element that
 * slides. Calls `onRun` with the side after a release past the threshold.
 */
export function startRowSwipe(event: PointerEvent, row: HTMLElement, body: HTMLElement, sides: ReadonlySet<SwipeSide>, onRun: (side: SwipeSide) => void): void {
  if (sides.size === 0 || !event.isPrimary) {
    return;
  }
  const pointerId = event.pointerId;
  const start = { x: event.clientX, y: event.clientY };
  let swiping: SwipeSide | null = null;
  let done = false;
  let armed = false;
  const width = row.getBoundingClientRect().width;
  const distance = runDistance(width);

  const finish = (run: boolean) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    if (swiping === null) {
      return;
    }
    const side = swiping;
    body.style.transition = 'transform 160ms ease-out';
    body.style.transform = '';
    const clean = () => {
      body.style.transition = '';
      row.classList.remove('swiping', 'to-right', 'to-left', 'armed');
    };
    body.addEventListener('transitionend', clean, { once: true });
    // A row that does not move (the same place) sends no transitionend.
    setTimeout(clean, 220);
    if (run) {
      onRun(side);
    }
  };
  const move = (moved: PointerEvent) => {
    if (moved.pointerId !== pointerId || done) {
      return;
    }
    const dx = moved.clientX - start.x;
    const dy = moved.clientY - start.y;
    if (swiping === null) {
      if (Math.abs(dy) > START_PX && Math.abs(dy) >= Math.abs(dx)) {
        // A vertical move: the list scrolls, and this pointer never swipes.
        done = true;
        finish(false);
        return;
      }
      if (Math.abs(dx) < START_PX || Math.abs(dx) < Math.abs(dy) * 1.5) {
        return;
      }
      const side: SwipeSide = dx > 0 ? 'right' : 'left';
      if (!sides.has(side)) {
        done = true;
        finish(false);
        return;
      }
      swiping = side;
      row.classList.add('swiping', side === 'right' ? 'to-right' : 'to-left');
    }
    // The row does not slide past its start in the other direction.
    const offset = swiping === 'right' ? Math.max(0, dx) : Math.min(0, dx);
    body.style.transform = `translateX(${offset}px)`;
    const nowArmed = Math.abs(offset) >= distance;
    if (nowArmed !== armed) {
      armed = nowArmed;
      row.classList.toggle('armed', armed);
      if (armed) {
        call({ type: 'haptic', kind: 'tick' });
      }
    }
  };
  const up = (ended: PointerEvent) => {
    if (ended.pointerId === pointerId) {
      finish(armed);
    }
  };
  const cancel = (ended: PointerEvent) => {
    if (ended.pointerId === pointerId) {
      finish(false);
    }
  };
  addEventListener('pointermove', move, { passive: true });
  addEventListener('pointerup', up);
  addEventListener('pointercancel', cancel);
}
