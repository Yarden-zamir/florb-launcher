import { ICON_SCALE } from '../model';
import { onTap } from '../press';
import { useLayer } from '../ui/layers';

/** Slider steps per 1.0 of scale: steps of 0.05. */
const STEPS = 20;

/** A scale on the slider's steps, in the range of `ICON_SCALE`. */
export function roundScale(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`No icon scale ${value}`);
  }
  const [low, high] = ICON_SCALE;
  return Math.min(high, Math.max(low, Math.round(value * STEPS) / STEPS));
}

/**
 * The icon size of one app (README R41): a slider over the grid, away from the app. The app shows each value while the
 * slider moves; the value is stored when the finger lifts.
 */
export function IconScaleBar({
  scale,
  at,
  onInput,
  onCommit,
  onDone,
}: {
  scale: number;
  at: { readonly top: number } | { readonly bottom: number };
  onInput: (scale: number) => void;
  onCommit: (scale: number) => void;
  onDone: () => void;
}) {
  const [low, high] = ICON_SCALE;
  useLayer(onDone);
  return (
    <div class="scale-bar" style={'top' in at ? { top: `${at.top}px` } : { bottom: `${at.bottom}px` }} onPointerDown={event => event.stopPropagation()}>
      <span class="scale-label">Icon size</span>
      <input
        type="range"
        min={low}
        max={high}
        step={1 / STEPS}
        value={scale}
        aria-label="Icon size"
        onInput={event => onInput(roundScale(event.currentTarget.valueAsNumber))}
        onChange={event => onCommit(roundScale(event.currentTarget.valueAsNumber))}
      />
      <span class="scale-value">{Math.round(scale * 100)}%</span>
      <button class="row-button" onPointerDown={onTap(onDone)}>
        Done
      </button>
    </div>
  );
}
