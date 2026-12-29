import type { Point } from '../press';
import { followPointer } from '../press';
import { call } from '../store';
import { useLayer } from '../ui/layers';
import { translate, type Metrics, type Shape } from './metrics';

/** The touch area of the resize handle: larger than the arc that shows, and at least 48 pixels. */
const RESIZE_HIT = 52;

/**
 * The resize frame (README R7). It follows what the tile shows (`tileShape`): the folder box, or the widget's cells. The
 * handle's arc sits just outside the frame's bottom right corner; its touch area is around that corner, kept on the
 * screen. `onEnd`: the finger lifted, or with false the touch ended in another way.
 */
export function ResizeFrame({
  m,
  shape,
  w,
  h,
  top,
  onSize,
  onEnd,
  onDone,
}: {
  m: Metrics;
  shape: Shape;
  w: number;
  h: number;
  top: number;
  onSize: (w: number, h: number) => void;
  onEnd: (w: number, h: number, lifted: boolean) => void;
  onDone: () => void;
}) {
  useLayer(onDone);
  const pressHandle = (event: PointerEvent) => {
    event.stopPropagation();
    if (!event.isPrimary) {
      return;
    }
    let size = { w, h };
    const cells = (start: number, moved: number, cell: number) => Math.max(1, Math.round((start * cell + moved) / cell));
    const move = (now: Point) => {
      const next = { w: cells(w, now.x - event.clientX, m.cellW), h: cells(h, now.y - event.clientY, m.cellH) };
      if (next.w !== size.w || next.h !== size.h) {
        size = next;
        call({ type: 'haptic', kind: 'tick' });
        onSize(size.w, size.h);
      }
    };
    followPointer(event, move, lifted => onEnd(size.w, size.h, lifted));
  };
  const handle = {
    x: Math.min(shape.x + shape.width - RESIZE_HIT / 2, m.width - RESIZE_HIT),
    y: Math.min(shape.y + shape.height - RESIZE_HIT / 2, m.dockTop - RESIZE_HIT),
  };
  return (
    <>
      <div class="resize-frame" style={{ transform: translate(shape.x, shape.y), width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }} />
      <div class="resize-handle" style={{ transform: translate(handle.x, handle.y), width: `${RESIZE_HIT}px`, height: `${RESIZE_HIT}px` }} aria-label="Resize handle" onPointerDown={pressHandle} />
      <div class="hint" style={{ top: `${top + 8}px` }}>
        <span role="status">
          {w} × {h} · drag the handle · tap outside when done
        </span>
      </div>
    </>
  );
}
