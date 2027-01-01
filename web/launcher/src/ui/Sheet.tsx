import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { onTap } from '../press';
import { useLauncher } from '../store';
import { useFocusInside } from './focusInside';
import { useLayer } from './layers';

/** A panel from the bottom of the screen. A tap above it or Back closes it. */
export function Sheet({
  title,
  onClose,
  short = false,
  children,
}: {
  title: string;
  onClose: () => void;
  /** At most half the screen high, with a lighter dim, so the page above stays in sight. */
  short?: boolean;
  children: ComponentChildren;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayer(onClose);
  useFocusInside(box);
  const { bottom, dots, ime } = useLauncher().insets;
  // The sheet sits over the keyboard, and the field that opened it stays in sight.
  useLayoutEffect(() => {
    const field = document.activeElement;
    if (ime > 0 && field !== box.current && box.current?.contains(field)) {
      field?.scrollIntoView({ block: 'nearest' });
    }
  }, [ime]);
  return (
    <div class={`sheet-layer${short ? ' short' : ''}`} style={{ paddingBottom: `${ime}px` }} onPointerDown={onTap(onClose)}>
      <div ref={box} class="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ paddingBottom: `${bottom + dots + 18}px` }} onPointerDown={event => event.stopPropagation()}>
        <h2 dir="auto">{title}</h2>
        {children}
      </div>
    </div>
  );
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
        <button aria-label={`Less ${label}`} onPointerDown={onTap(() => onChange(Math.max(low, value - step)))}>
          −
        </button>
        <span aria-live="polite">{value}</span>
        <button aria-label={`More ${label}`} onPointerDown={onTap(() => onChange(Math.min(high, value + step)))}>
          +
        </button>
      </div>
    </div>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <div class="row" role="switch" tabIndex={0} aria-checked={value} aria-label={label} onPointerDown={onTap(() => onChange(!value))}>
      <span class="row-label">{label}</span>
      <span class={`switch${value ? ' on' : ''}`} />
    </div>
  );
}

/** A button of a row of choices. */
export type Option<T> = { readonly value: T; readonly label: string };

/** Buttons of which one is on. `wrap`: long rows put the buttons under the label. */
export function Pick<T extends string | number>({ label, options, value, wrap = true, onChange }: { label: string; options: ReadonlyArray<Option<T>>; value: T | null; wrap?: boolean; onChange: (value: T) => void }) {
  return (
    <div class={`row${wrap ? ' wrap' : ''}`}>
      <span class="row-label">{label}</span>
      <div class="choice" role="radiogroup" aria-label={label}>
        {options.map(option => (
          <button key={option.value} role="radio" aria-checked={option.value === value} class={option.value === value ? 'on' : ''} onPointerDown={onTap(() => onChange(option.value))}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One of `options`. `labels`: the text of an option, where it is not the option itself. */
export function Choice<T extends string>({ options, labels, ...rest }: { label: string; options: ReadonlyArray<T>; value: T; labels?: Partial<Record<T, string>>; onChange: (value: T) => void }) {
  return <Pick {...rest} wrap={false} options={options.map(value => ({ value, label: labels?.[value] ?? value }))} />;
}

/** A row that opens or picks something. `detail`: its value now, at the end of the row. */
export function RowButton({ label, detail, icon, onPress }: { label: string; detail?: string; icon?: ComponentChildren; onPress: () => void }) {
  return (
    <div class={`row${icon === undefined ? '' : ' picker-app'}`} role="button" tabIndex={0} onPointerDown={onTap(onPress)}>
      {icon}
      <span class="row-label" dir="auto">
        {label}
      </span>
      {detail !== undefined && (
        <span class="row-value" dir="auto">
          {detail}
        </span>
      )}
    </div>
  );
}

export function SheetButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button class="sheet-button" onPointerDown={onTap(onPress)}>
      {label}
    </button>
  );
}
