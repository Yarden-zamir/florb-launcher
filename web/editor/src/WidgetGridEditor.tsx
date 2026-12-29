/**
 * The grid of an Android widget pane (README R59, R73): one labelled box per place, as the phone lays them out. Drag a
 * box to move it, drag a handle of the selected box to resize it within the size limits of its widgets, click an empty
 * cell to add a box. Real widgets draw only on the phone; a box that this editor moves keeps its widget there, and a
 * new box shows "Tap to add …" on the phone until the person taps it.
 *
 * The phone's widget report (`GET /api/widgets`) gives the providers with their size rules and the size of the pane,
 * so the cells and the limits here are the phone's. Without a report: a 412 dp wide phone, and any size.
 */
import { useMemo, useRef, useState } from 'preact/hooks';
import {
  APP_WIDGET_GRID_LIMITS,
  APP_WIDGETS_LIMIT,
  boxLimits,
  cellMetrics,
  defaultWidgetSpan,
  dpCells,
  gridSize,
  newBoxId,
  placeItem,
  placeNewBox,
  providerLabel,
  removeAppWidgetItem,
  resizeRect,
  type AppWidgetGrid,
  type AppWidgetItem,
  type Edges,
  type PaneBackground,
} from '../../../src/appWidgetGrid';
import type { AndroidWidgetPaneSpec } from '../../../src/config';
import type { WidgetProvider, WidgetsUpload } from '../../../src/remote/protocol';
import { firstFree, fits, type Rect } from '../../launcher/src/grid';
import { putPane, type Edit } from './layout';
import { Button, followPointer, keys, Segmented, SectionLabel, Stepper } from './ui';

/** The phone screen in the editor, in CSS pixels, and the pane size in dp that it stands for without a report. */
const SCREEN = { width: 360, insetTop: 24, insetBottom: 40 } as const;
const FALLBACK_PANE_DP = { width: 412, height: 796 } as const;
/** `--card` of web/launcher/src/styles.css. */
const CARD_COLOR = 'rgba(46, 46, 50, 0.97)';

export function backgroundCss(background: PaneBackground | undefined): string | undefined {
  return background === undefined ? undefined : background === 'card' ? CARD_COLOR : background;
}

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

type Props = { pane: AndroidWidgetPaneSpec; widgets: WidgetsUpload | null; edit: Edit };

export function WidgetGridEditor({ pane, widgets, edit }: Props) {
  const grid = pane.appWidgets;
  const [selected, setSelected] = useState<string | null>(null);
  const [addAt, setAddAt] = useState<{ readonly col: number; readonly row: number } | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const paneDp = widgets?.panes[pane.id] ?? FALLBACK_PANE_DP;
  const scale = SCREEN.width / paneDp.width;
  const viewport = paneDp.height * scale;
  const m = cellMetrics(SCREEN.width, viewport, grid, scale);
  const cells = dpCells(paneDp.width, paneDp.height, grid);
  const contentHeight = Math.max(viewport, m.height(grid.rows));
  /** The grid of the last render, for a drag that started before it: a field commits its text when a press starts. */
  const latestGrid = useRef(grid);
  latestGrid.current = grid;
  const set = (next: AppWidgetGrid) => edit(config => putPane(config, { ...pane, appWidgets: next }));
  const free = firstFree(grid.items, 1, 1, gridSize(grid));
  const selectedItem = grid.items.find(item => item.id === selected) ?? null;
  const providers = useMemo(() => new Map((widgets?.providers ?? []).map(provider => [provider.provider, provider])), [widgets]);
  const limitsOf = (item: AppWidgetItem) => boxLimits(item, grid, cells, provider => providers.get(provider));
  const selectedLimits = selectedItem === null ? null : limitsOf(selectedItem);

  /** Follows the pointer from `event` on: `place` gives the box's place for a pointer moved by dx, dy cells. */
  const track = (event: PointerEvent, item: AppWidgetItem, place: (cols: number, rows: number) => Rect, onClick: () => void) => {
    const startX = event.clientX;
    const startY = event.clientY;
    let latest: Gesture | null = null;
    const move = (moveEvent: PointerEvent) => {
      const rect = place(Math.round((moveEvent.clientX - startX) / m.stepX), Math.round((moveEvent.clientY - startY) / m.stepY));
      latest = { id: item.id, rect, free: fits(grid.items, rect, gridSize(grid), item.id) };
      setGesture(latest);
    };
    followPointer(event, move, lifted => {
      setGesture(null);
      if (latest === null) {
        if (lifted) {
          onClick();
        }
        return;
      }
      const next = lifted && latest.free ? placeItem(latestGrid.current, item.id, latest.rect) : null;
      if (next !== null) {
        set(next);
      }
    });
  };

  const pressBox = (item: AppWidgetItem) => (event: PointerEvent) =>
    track(
      event,
      item,
      (cols, rows) => ({ ...item, col: Math.min(Math.max(item.col + cols, 0), grid.columns - item.w), row: Math.min(Math.max(item.row + rows, 0), grid.rows - item.h) }),
      () => setSelected(item.id),
    );

  const pressHandle = (item: AppWidgetItem, edges: Edges) => (event: PointerEvent) =>
    track(event, item, (cols, rows) => resizeRect(item, edges, cols, rows, gridSize(grid), limitsOf(item) ?? undefined), () => undefined);

  const boxStyle = (rect: Rect, radius: number) => {
    const box = m.box(rect);
    return { transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: `${Math.max(radius * scale, 6)}px` };
  };

  /** The handles of the selected box: only the axes on which its widgets resize, like the phone's frame. */
  const handles =
    selectedLimits === null ? [] : HANDLES.filter(({ edges }) => (!(edges.left || edges.right) || selectedLimits.minW < selectedLimits.maxW) && (!(edges.top || edges.bottom) || selectedLimits.minH < selectedLimits.maxH));

  const add = (provider: WidgetProvider, at: { readonly col: number; readonly row: number }) => {
    const size = defaultWidgetSpan(provider, cells, grid, grid.padding);
    const limits = boxLimits({ id: '', col: 0, row: 0, ...size, widgets: [provider.provider] }, grid, cells, () => provider) ?? { minW: size.w, maxW: size.w, minH: size.h, maxH: size.h };
    const rect = placeNewBox(grid, at.col, at.row, size, limits);
    if (rect === null) {
      return false;
    }
    const id = newBoxId(grid);
    set({ ...grid, items: [...grid.items, { id, ...rect, widgets: [provider.provider] }] });
    setAddAt(null);
    setSelected(id);
    return true;
  };

  return (
    <div class="card summary">
      <div class="section-label">
        Android widget pane · {pane.label} · {grid.columns} × {grid.rows}
      </div>
      <div
        class="widget-grid-phone screen"
        style={{ width: `${SCREEN.width}px`, height: `${contentHeight + SCREEN.insetTop + SCREEN.insetBottom}px`, backgroundColor: backgroundCss(grid.background) }}
        onPointerDown={() => {
          setSelected(null);
          setAddAt(null);
        }}
      >
        <div class="widget-grid-area" style={{ top: `${SCREEN.insetTop}px`, height: `${contentHeight}px` }}>
          {Array.from({ length: grid.rows * grid.columns }, (_, index) => {
            const cell = { col: index % grid.columns, row: Math.floor(index / grid.columns) };
            const chosen = addAt?.col === cell.col && addAt.row === cell.row;
            return (
              <div
                key={index}
                class={`widget-grid-cell${chosen ? ' chosen' : ''}`}
                style={boxStyle({ ...cell, w: 1, h: 1 }, 12)}
                data-tip="Add a widget box here"
                onPointerDown={event => {
                  event.stopPropagation();
                  setSelected(null);
                  setAddAt(cell);
                }}
              />
            );
          })}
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
                {...keys(`${providers.get(first)?.label ?? providerLabel(first)}, column ${item.col + 1}, row ${item.row + 1}`, () => setSelected(item.id), (dx, dy) => {
                  const next = placeItem(grid, item.id, { ...item, col: item.col + dx, row: item.row + dy });
                  if (next !== null) {
                    set(next);
                  }
                })}
              >
                <span class="widget-grid-label">{providers.get(first)?.label ?? providerLabel(first)}</span>
                {rest.length > 0 && <span class="widget-grid-stack">+{rest.length} in the stack</span>}
                <span class="widget-grid-size mono">
                  {rect.w} × {rect.h}
                </span>
              </div>
            );
          })}
          {selectedItem !== null &&
            gesture === null &&
            handles.map(handle => {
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
      {addAt !== null ? (
        <AddBox widgets={widgets} full={grid.items.length >= APP_WIDGETS_LIMIT} sizeOf={provider => defaultWidgetSpan(provider, cells, grid, grid.padding)} onPick={provider => add(provider, addAt)} onCancel={() => setAddAt(null)} />
      ) : selectedItem === null ? (
        <>
          <p class="muted small">{grid.items.length === 0 ? 'No widgets yet. ' : 'Click a box for its settings. Drag a box to move it; drag a handle of the selected box to resize it. '}Click an empty cell to add a widget box there.</p>
          <Button tip="Add a widget box at the first free cell." disabled={free === null} onClick={() => setAddAt(free)}>
            Add widget box
          </Button>
        </>
      ) : (
        <BoxFields item={selectedItem} grid={grid} limits={selectedLimits} known={selectedItem.widgets.some(provider => providers.has(provider))} set={set} onRemoved={() => setSelected(null)} />
      )}
      <p class="muted small">
        Real Android widgets draw only on the phone. A box keeps its widget there when it moves or resizes here. On a phone without the widget, the box shows "Tap to add …": a tap there adds it.{' '}
        {widgets === null ? 'The phone has not sent its widget list yet: sizes here are not limited.' : widgets.panes[pane.id] === undefined ? 'The phone has not sent the size of this pane yet: the cells here are for a 412 dp wide phone.' : 'The cells and the size limits are those of the phone.'}
      </p>
    </div>
  );
}

type PaddingChoice = 'pane' | 'on' | 'off';

/** The provider list of the phone's report, with a search field: a click adds a box of the provider's default size. */
function AddBox({
  widgets,
  full,
  sizeOf,
  onPick,
  onCancel,
}: {
  widgets: WidgetsUpload | null;
  full: boolean;
  sizeOf: (provider: WidgetProvider) => { readonly w: number; readonly h: number };
  onPick: (provider: WidgetProvider) => boolean;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [noRoom, setNoRoom] = useState<string | null>(null);
  const sorted = useMemo(
    () => [...(widgets?.providers ?? [])].sort((a, b) => a.app.localeCompare(b.app) || a.label.localeCompare(b.label)),
    [widgets],
  );
  const needle = query.trim().toLowerCase();
  const shown = needle === '' ? sorted : sorted.filter(provider => provider.label.toLowerCase().includes(needle) || provider.app.toLowerCase().includes(needle));
  return (
    <div class="panel-body">
      <SectionLabel>Add a widget box</SectionLabel>
      {full ? (
        <p>The pane holds {APP_WIDGETS_LIMIT} boxes, the most that it can hold.</p>
      ) : widgets === null ? (
        <p>The phone has not sent its list of widgets yet. Turn on Remote control on the phone and open Florb.</p>
      ) : (
        <>
          <input class="field" placeholder="Search widgets" value={query} aria-label="Search widgets" onInput={event => setQuery(event.currentTarget.value)} />
          {noRoom !== null && <p class="banner warn">{noRoom}</p>}
          <ul class="widget-provider-list">
            {shown.map(provider => {
              const size = sizeOf(provider);
              return (
                <li key={provider.provider}>
                  <button
                    type="button"
                    data-tip={provider.provider}
                    onClick={() => setNoRoom(onPick(provider) ? null : `${provider.label} needs ${size.w} × ${size.h} cells, and the grid has no free place of that size.`)}
                  >
                    <span class="widget-grid-label">{provider.label}</span>
                    <span class="muted small">
                      {provider.app} · {size.w} × {size.h}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div class="row-end">
        <Button tip="Close the list." onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function BoxFields({
  item,
  grid,
  limits,
  known,
  set,
  onRemoved,
}: {
  item: AppWidgetItem;
  grid: AppWidgetGrid;
  limits: { readonly minW: number; readonly maxW: number; readonly minH: number; readonly maxH: number } | null;
  known: boolean;
  set: (grid: AppWidgetGrid) => void;
  onRemoved: () => void;
}) {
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
      <p class="muted small">
        {!known
          ? 'The phone did not report these widgets: any size.'
          : limits === null
            ? `The widgets do not resize: ${item.w} × ${item.h} cells.`
            : `Size limits: ${limits.minW} to ${limits.maxW} columns, ${limits.minH} to ${limits.maxH} rows.`}
      </p>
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
