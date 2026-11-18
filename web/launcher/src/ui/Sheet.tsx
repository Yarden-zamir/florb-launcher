import type { ComponentChildren } from 'preact';
import { press } from '../press';

/** A panel from the bottom of the screen. A tap above it closes it. */
export function Sheet({
  title,
  bottom,
  onClose,
  short = false,
  children,
}: {
  title: string;
  bottom: number;
  onClose: () => void;
  /** At most half the screen high, with a lighter dim, so the page above stays in sight. */
  short?: boolean;
  children: ComponentChildren;
}) {
  return (
    <div class={`sheet-layer${short ? ' short' : ''}`} onPointerDown={event => press(event, { onTap: onClose })}>
      <div class="sheet" style={{ paddingBottom: `${bottom + 18}px` }} onPointerDown={event => event.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function tap(run: () => void) {
  return (event: PointerEvent) => press(event, { onTap: run });
}

export function Stepper({
  label,
  value,
  range: [low, high],
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div class="row">
      <span class="row-label">{label}</span>
      <div class="stepper">
        <button aria-label={`Less ${label}`} onPointerDown={tap(() => onChange(Math.max(low, value - step)))}>
          −
        </button>
        <span>{value}</span>
        <button aria-label={`More ${label}`} onPointerDown={tap(() => onChange(Math.min(high, value + step)))}>
          +
        </button>
      </div>
    </div>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <div class="row" role="switch" aria-checked={value} onPointerDown={tap(() => onChange(!value))}>
      <span class="row-label">{label}</span>
      <span class={`switch${value ? ' on' : ''}`} />
    </div>
  );
}

/** One of `options`. `labels`: the text of an option, where it is not the option itself. */
export function Choice<T extends string>({
  label,
  options,
  value,
  labels,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<T>;
  value: T;
  labels?: Partial<Record<T, string>>;
  onChange: (value: T) => void;
}) {
  return (
    <div class="row">
      <span class="row-label">{label}</span>
      <div class="choice">
        {options.map(option => (
          <button key={option} class={option === value ? 'on' : ''} onPointerDown={tap(() => onChange(option))}>
            {labels?.[option] ?? option}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SheetButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button class="sheet-button" onPointerDown={tap(onPress)}>
      {label}
    </button>
  );
}
