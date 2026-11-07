/**
 * The grid of an Android widget pane (README R59): one labelled box per place, as the phone lays them out. Drag a box
 * to move it, drag a handle of the selected box to resize it. Real widgets draw only on the phone; a box that this
 * editor moves keeps its widget there.
 */
import { useState } from 'preact/hooks';
import { APP_WIDGET_GRID_LIMITS, cellMetrics, gridSize, placeItem, providerLabel, removeAppWidgetItem, resizeRect, type AppWidgetGrid, type AppWidgetItem, type Edges } from '../../../src/appWidgetGrid';
import type { AndroidWidgetPaneSpec, Config } from '../../../src/config';
import { fits, type Rect } from '../../launcher/src/grid';
import { putPane } from './layout';
import { Button, Segmented, SectionLabel, Stepper } from './ui';

/** The phone screen in the editor, in CSS pixels, and the phone width in dp that it stands for. */
const SCREEN = { width: 360, height: 760, insetTop: 24, insetBottom: 40 } as const;
const PHONE_WIDTH_DP = 412;
const SCALE = SCREEN.width / PHONE_WIDTH_DP;

const HANDLES: ReadonlyArray<{ readonly name: string; readonly edges: Edges }> = [
  { name: 'left', edges: { left: true, top: false, right: false, bottom: false } },
  { name: 'top', edges: { left: false, top: true, right: false, bottom: false } },
  { name: 'right', edges: { left: false, top: false, right: true, bottom: false } },
  { name: 'bottom', edges: { left: false, top: false, right: false, bottom: true } },
  { name: 'top-left', edges: { left: true, top: true, right: false, bottom: false } },
  { name: 'top-right', edges: { left: false, top: true, right: true, bottom: false } },
  { name: 'bottom-left', edges: { left: true, top: false, right: false, bottom: true } },
  { name: 'bottom-right', edges: { left: false, top: false, right: true, bottom: true } },
];

/** A move or a resize that runs: the box's place now, and whether it is free. */
type Gesture = { readonly id: string; readonly rect: Rect; readonly free: boolean };

type Props = { pane: AndroidWidgetPaneSpec; edit: (change: (config: Config) => Config | null) => void };

export function WidgetGridEditor({ pane, edit }: Props) {
  const grid = pane.appWidgets;
  const [selected, setSelected] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const viewport = SCREEN.height - SCREEN.insetTop - SCREEN.insetBottom;
  const m = cellMetrics(SCREEN.width, viewport, grid, SCALE);
  const contentHeight = Math.max(viewport, m.height(grid.rows));
  const set = (next: AppWidgetGrid) => edit(config => putPane(config, { ...pane, appWidgets: next }));
  const selectedItem = grid.items.find(item => item.id === selected) ?? null;

  /** Follows the pointer from `event` on: `place` gives the box's place for a pointer moved by dx, dy cells. */
  const track = (event: PointerEvent, item: AppWidgetItem, place: (cols: number, rows: number) => Rect, onClick: () => void) => {
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    let latest: Gesture | null = null;
    const move = (moveEvent: PointerEvent) => {
      const rect = place(Math.round((moveEvent.clientX - startX) / m.stepX), Math.round((moveEvent.clientY - startY) / m.stepY));
      latest = { id: item.id, rect, free: fits(grid.items, rect, gridSize(grid), item.id) };
      setGesture(latest);
    };
    const end = (commit: boolean) => () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setGesture(null);
      if (latest === null) {
        onClick();
        return;
      }
      const next = commit && latest.free ? placeItem(grid, item.id, latest.rect) : null;
      if (next !== null) {
        set(next);
      }
    };
    const up = end(true);
    const cancel = end(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  const pressBox = (item: AppWidgetItem) => (event: PointerEvent) =>
    track(
      event,
      item,
      (cols, rows) => ({ ...item, col: Math.min(Math.max(item.col + cols, 0), grid.columns - item.w), row: Math.min(Math.max(item.row + rows, 0), grid.rows - item.h) }),
      () => setSelected(item.id),
    );

  const pressHandle = (item: AppWidgetItem, edges: Edges) => (event: PointerEvent) => track(event, item, (cols, rows) => resizeRect(item, edges, cols, rows, gridSize(grid)), () => undefined);

  const boxStyle = (rect: Rect, radius: number) => {
    const box = m.box(rect);
    return { transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: `${Math.max(radius * SCALE, 6)}px` };
  };

  return (
    <div class="card summary">
      <div class="section-label">
        Android widget pane · {pane.label} · {grid.columns} × {grid.rows}
      </div>
      <div class="widget-grid-phone screen" style={{ width: `${SCREEN.width}px`, height: `${contentHeight + SCREEN.insetTop + SCREEN.insetBottom}px` }} onPointerDown={() => setSelected(null)}>
        <div class="widget-grid-area" style={{ top: `${SCREEN.insetTop}px`, height: `${contentHeight}px` }}>
          {Array.from({ length: grid.rows * grid.columns }, (_, index) => (
            <div key={index} class="widget-grid-cell" style={boxStyle({ col: index % grid.columns, row: Math.floor(index / grid.columns), w: 1, h: 1 }, 12)} />
          ))}
          {grid.rows > grid.screenRows && <div class="widget-grid-fold" style={{ top: `${m.height(grid.screenRows)}px` }} data-tip="The end of the first screen. The rows below scroll on the phone." />}
          {gesture !== null && <div class={`drop-slot${gesture.free ? '' : ' blocked'}`} style={boxStyle(gesture.rect, grid.items.find(item => item.id === gesture.id)?.radius ?? grid.radius)} />}
          {grid.items.map(item => {
            const moving = gesture?.id === item.id && gesture.free;
            const rect = moving ? gesture.rect : item;
            const [first = '', ...rest] = item.widgets;
            return (
              <div
                key={item.id}
                class={`widget-grid-box${item.id === selected ? ' selected' : ''}`}
                style={boxStyle(rect, item.radius ?? grid.radius)}
                data-tip={item.widgets.join('\n')}
                onPointerDown={pressBox(item)}
              >
                <span class="widget-grid-label">{providerLabel(first)}</span>
                {rest.length > 0 && <span class="widget-grid-stack">+{rest.length} in the stack</span>}
                <span class="widget-grid-size mono">
                  {rect.w} × {rect.h}
                </span>
              </div>
            );
          })}
          {selectedItem !== null &&
            gesture === null &&
            HANDLES.map(handle => {
              const box = m.box(selectedItem);
              const x = handle.edges.left ? box.x : handle.edges.right ? box.x + box.width : box.x + box.width / 2;
              const y = handle.edges.top ? box.y : handle.edges.bottom ? box.y + box.height : box.y + box.height / 2;
              return (
                <div
                  key={handle.name}
                  class={`widget-grid-handle ${handle.name}`}
                  style={{ transform: `translate(${x - 9}px, ${y - 9}px)` }}
                  aria-label={`Resize from the ${handle.name}`}
                  onPointerDown={pressHandle(selectedItem, handle.edges)}
                />
              );
            })}
        </div>
      </div>
      {grid.items.length === 0 ? (
        <p>No widgets yet. Long-press an empty cell on the phone to add one.</p>
      ) : selectedItem === null ? (
        <p class="muted small">Click a box for its settings. Drag a box to move it; drag a handle of the selected box to resize it.</p>
      ) : (
        <BoxFields item={selectedItem} grid={grid} set={set} onRemoved={() => setSelected(null)} />
      )}
      <p class="muted small">
        Real Android widgets draw only on the phone. A box keeps its widget there when it moves or resizes here. On a phone without the widget, the box shows "Tap to add … again". The phone keeps each widget within its own size limits when you resize it there.
      </p>
    </div>
  );
}

type PaddingChoice = 'pane' | 'on' | 'off';

function BoxFields({ item, grid, set, onRemoved }: { item: AppWidgetItem; grid: AppWidgetGrid; set: (grid: AppWidgetGrid) => void; onRemoved: () => void }) {
  const update = (next: AppWidgetItem) => set({ ...grid, items: grid.items.map(candidate => (candidate.id === item.id ? next : candidate)) });
  const padding: PaddingChoice = item.padding === undefined ? 'pane' : item.padding ? 'on' : 'off';
  /** The item with `key` set, or without it for undefined: a stored box never holds an undefined field. */
  const withField = <K extends 'padding' | 'radius'>(key: K, value: AppWidgetItem[K] | undefined): AppWidgetItem => {
    const next: { -readonly [P in keyof AppWidgetItem]: AppWidgetItem[P] } = { ...item };
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
    return next;
  };
  const withPadding = (choice: PaddingChoice) => withField('padding', choice === 'pane' ? undefined : choice === 'on');
  const withoutRadius = () => withField('radius', undefined);
  return (
    <div class="panel-body">
      <SectionLabel>Box {item.id}</SectionLabel>
      <ol class="small">
        {item.widgets.map((provider, index) => (
          <li key={index}>
            <code>{provider}</code>
          </li>
        ))}
      </ol>
      <Segmented<PaddingChoice>
        label="Widget padding"
        value={padding}
        options={[
          { value: 'pane', text: `Like the pane (${grid.padding ? 'on' : 'off'})`, tip: "The pane's switch decides." },
          { value: 'on', text: 'On', tip: "Android's default padding." },
          { value: 'off', text: 'Off', tip: 'The widget fills its box.' },
        ]}
        onChange={choice => update(withPadding(choice))}
      />
      <Stepper
        label="Corner radius (dp)"
        tip="The radius that clips this box. 0: square corners."
        value={item.radius ?? grid.radius}
        min={APP_WIDGET_GRID_LIMITS.radius[0]}
        max={APP_WIDGET_GRID_LIMITS.radius[1]}
        step={4}
        onChange={radius => update({ ...item, radius })}
      />
      <div class="row-end">
        {item.radius !== undefined && (
          <Button tip={`Use the pane's corner radius (${grid.radius} dp).`} onClick={() => update(withoutRadius())}>
            Corners like the pane
          </Button>
        )}
        <Button
          danger
          tip="Remove this box. The phone removes its widgets at the next sync. Undo brings the box back, but not the widgets."
          onClick={() => {
            set(removeAppWidgetItem(grid, item.id));
            onRemoved();
          }}
        >
          Remove box
        </Button>
      </div>
    </div>
  );
}
