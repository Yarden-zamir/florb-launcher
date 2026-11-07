/** Small parts that the sheets share. */

/** The time of the slide in and out, in ms. The same as `.fsheet` in styles.css. */
export const SLIDE_MS = 220;

/** One choice of a few, as a row of chips. */
export function Chips<T extends string>({ label, options, value, onPick }: { label: string; options: ReadonlyArray<{ readonly key: T; readonly label: string }>; value: T; onPick: (key: T) => void }) {
  return (
    <div class="fsheet-chips-row">
      <div class="fsheet-label">{label}</div>
      <div class="fsheet-chips">
        {options.map(option => (
          <button key={option.key} class={option.key === value ? 'on' : ''} aria-pressed={option.key === value} onClick={() => onPick(option.key)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

