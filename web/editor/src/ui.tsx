/** Shared controls in the tick3d neo-brutalism style (neo-brutalism skill). No native tooltips, checkboxes or selects. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export function Button({
  children,
  tip,
  onClick,
  primary = false,
  danger = false,
  disabled = false,
  label,
}: {
  children: ComponentChildren;
  tip: string;
  onClick: () => void;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** The name for screen readers when the button shows only a sign, such as ✕. */
  label?: string;
}) {
  return (
    <button type="button" class={`btn${primary ? ' primary' : ''}${danger ? ' danger' : ''}`} aria-label={label} data-tip={tip} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

export function Switch({ label, tip, checked, onChange, disabled = false }: { label: string; tip: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <label class="choice" data-tip={tip}>
      <input type="checkbox" role="switch" class="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}

/**
 * The typed text of a field, and `value` again when `value` changes. It changes during the render, not in an effect: an
 * effect runs after the first paint and wrote `value` over text typed in that gap.
 */
function useDraft(value: string): [string, (text: string) => void] {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  return [text, setText];
}

/**
 * A text field. It keeps the typed text locally and commits it on Enter or when it loses focus, so one edit is one
 * undo step. `invalid` marks it with the error colours.
 */
export function Field({
  label,
  tip,
  value,
  onCommit,
  mono = false,
  invalid = false,
  disabled = false,
  placeholder,
}: {
  label: string;
  tip: string;
  value: string;
  onCommit: (value: string) => void;
  mono?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useDraft(value);
  return (
    <label class="field-row">
      <span class="field-label">{label}</span>
      <input
        class={`field${mono ? ' mono' : ''}`}
        data-tip={tip}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid}
        spellcheck={false}
        onInput={event => setText(event.currentTarget.value)}
        onChange={() => text !== value && onCommit(text)}
        onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
      />
    </label>
  );
}

/** A text area for code that commits on blur, like `Field`. */
export function CodeField({ label, tip, value, limit, onCommit }: { label: string; tip: string; value: string; limit: number; onCommit: (value: string) => void }) {
  const [text, setText] = useDraft(value);
  return (
    <label class="field-row">
      <span class="field-label">
        {label} <span class="muted small">{text.length} / {limit}</span>
      </span>
      <textarea
        class="field mono code"
        data-tip={tip}
        value={text}
        rows={6}
        wrap="off"
        spellcheck={false}
        aria-invalid={text.length > limit}
        onInput={event => setText(event.currentTarget.value)}
        onChange={() => text !== value && text.length <= limit && onCommit(text)}
      />
    </label>
  );
}

export type Option = readonly [value: string, text: string];

/**
 * A list of choices. With `pick`, it is a menu that adds something: it shows that text, and goes back to it after each
 * choice. `children` come after the options, for a group of them.
 */
export function Select({ label, tip, options, value = '', pick, onChange, children }: { label: string; tip?: string; options: ReadonlyArray<Option>; value?: string; pick?: string; onChange: (value: string) => void; children?: ComponentChildren }) {
  return (
    <label class="field-row" data-tip={tip}>
      <span class="field-label">{label}</span>
      <select
        class="field"
        value={value}
        onChange={event => {
          const next = event.currentTarget.value;
          if (pick !== undefined) {
            event.currentTarget.value = '';
          }
          if (pick === undefined || next !== '') {
            onChange(next);
          }
        }}
      >
        {pick !== undefined && <option value="">{pick}</option>}
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
        {children}
      </select>
    </label>
  );
}

const ARROWS: Readonly<Record<string, readonly [dx: number, dy: number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The keyboard for something that the mouse clicks and drags: Enter or Space opens it, an arrow key moves it one step. */
export function keys(label: string, open: () => void, move?: (dx: number, dy: number) => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': label,
    onKeyDown: (event: KeyboardEvent) => {
      const step = ARROWS[event.key];
      if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        open();
      } else if (step !== undefined && move !== undefined) {
        move(...step);
      } else {
        return;
      }
      event.preventDefault();
    },
  };
}

/** Follows the pointer from a press until it lifts (`end(true)`) or the browser takes it away (`end(false)`). */
export function followPointer(event: PointerEvent, move: (event: PointerEvent) => void, end: (lifted: boolean) => void): void {
  event.stopPropagation();
  event.preventDefault();
  // A text field with the focus commits its text first, so read the layout after this call, not before.
  (document.activeElement as HTMLElement | null)?.blur();
  const stop = new AbortController();
  const done = (lifted: boolean) => () => {
    stop.abort();
    end(lifted);
  };
  window.addEventListener('pointermove', move, stop);
  window.addEventListener('pointerup', done(true), stop);
  window.addEventListener('pointercancel', done(false), stop);
}

export function Stepper({
  label,
  tip,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  tip: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div class="stepper-row" data-tip={tip}>
      <span class="field-label">{label}</span>
      <div class="seg">
        <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>
          −
        </button>
        <span class="stepper-value mono">{value}</span>
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>
          +
        </button>
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ readonly value: T; readonly text: string; readonly tip: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div class="stepper-row">
      <span class="field-label">{label}</span>
      <div class="seg" role="group" aria-label={label}>
        {options.map(option => (
          <button key={option.value} type="button" aria-pressed={option.value === value} data-tip={option.tip} onClick={() => onChange(option.value)}>
            {option.text}
          </button>
        ))}
      </div>
    </div>
  );
}

export type StickerTone = 'ok' | 'wait' | 'other' | 'info' | 'warn' | 'accent';

export function Sticker({ children, tone, tip, tilt = -2 }: { children: ComponentChildren; tone: StickerTone; tip: string; tilt?: number }) {
  return (
    <span class={`sticker ${tone}`} data-tip={tip} tabIndex={0} style={{ '--tilt': `${tilt}deg` }}>
      {children}
    </span>
  );
}

export function SectionLabel({ children }: { children: ComponentChildren }) {
  return <div class="section-label">{children}</div>;
}

/** The browser's modal dialog: it keeps the focus inside, closes on Escape and gives the focus back. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} class="dialog" aria-label={title} onClose={onClose} onPointerDown={event => event.target === dialog.current && onClose()}>
      <div class="dialog-body">
        <div class="dialog-head">
          <h2>{title}</h2>
          <Button tip="Close this panel (Escape)." label="Close" onClick={onClose}>
            ✕
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

type Tip = { readonly text: string; readonly x: number; readonly y: number; readonly below: boolean };

/**
 * One tooltip for the whole page. Any element with `data-tip` gets it: after 300 ms of hover, at once on keyboard
 * focus. It is a popover, so no `overflow` clips it and it shows over an open dialog.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let timer = 0;
    let shownFor: Element | null = null;
    const show = (element: Element) => {
      const text = element.getAttribute('data-tip');
      if (text === null || text === '') {
        return;
      }
      const box = element.getBoundingClientRect();
      const below = box.top < 64;
      shownFor = element;
      setTip({ text, x: Math.min(Math.max(box.left + box.width / 2, 150), window.innerWidth - 150), y: below ? box.bottom + 8 : box.top - 8, below });
    };
    const hide = () => {
      window.clearTimeout(timer);
      shownFor = null;
      setTip(null);
    };
    const target = (event: Event) => (event.target instanceof Element ? event.target.closest('[data-tip]') : null);
    const over = (event: MouseEvent) => {
      const element = target(event);
      if (element === shownFor) {
        return;
      }
      hide();
      if (element !== null) {
        timer = window.setTimeout(() => show(element), 300);
      }
    };
    const focus = (event: FocusEvent) => {
      const element = target(event);
      if (element !== null && element.matches(':focus-visible')) {
        hide();
        show(element);
      }
    };
    const key = (event: KeyboardEvent) => event.key === 'Escape' && hide();
    document.addEventListener('mouseover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mouseover', over);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', key);
    };
  }, []);
  if (tip === null) {
    return null;
  }
  return (
    <div class="tooltip" role="tooltip" popover="manual" ref={showPopover} style={{ left: `${tip.x}px`, top: `${tip.y}px`, transform: `translate(-50%, ${tip.below ? '0' : '-100%'})` }}>
      {tip.text}
    </div>
  );
}

/** Opens a popover element once it is on the page. */
export function showPopover(element: HTMLElement | null): void {
  if (element !== null && !element.matches(':popover-open')) {
    element.showPopover();
  }
}

/** "12 s ago", "4 min ago", "3 h ago", or the date. */
export function ago(time: number | null | undefined, now: number): string {
  if (time === null || time === undefined) {
    return 'never';
  }
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) {
    return `${seconds} s ago`;
  }
  if (seconds < 3600) {
    return `${Math.round(seconds / 60)} min ago`;
  }
  if (seconds < 86_400) {
    return `${Math.round(seconds / 3600)} h ago`;
  }
  return new Date(time).toLocaleString();
}
