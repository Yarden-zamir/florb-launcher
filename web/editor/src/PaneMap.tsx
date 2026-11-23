/**
 * The page map: every pane at its position, and under it the off-map panes (README R56). Drag a pane to move it; a pane
 * in the target cell takes its old place. Drag a pane to Off the map to take it off, or an off-map pane to a cell.
 */
import { useState } from 'preact/hooks';
import {
  isAndroidWidgetPane,
  isHomePane,
  isWidgetPane,
  launcherPane,
  launcherPaneKind,
  mapPanes,
  movePane,
  newAndroidWidgetPane,
  newId,
  newSitePane,
  newWidgetPane,
  paneAt,
  reachablePanes,
  type Config,
  type MapCell,
  type PaneSpec,
} from '../../../src/config';
import { EXAMPLE_WIDGET } from '../../launcher/src/widget';
import { putPane } from './layout';
import { Sticker } from './ui';

const KIND_TEXT = {
  grid: 'Grid',
  drawer: 'App list',
  search: 'Search',
  canvas: 'Canvas',
  site: 'Website',
  widget: 'Widget',
  appWidgets: 'Android widgets',
} as const;

export function paneKind(pane: PaneSpec): keyof typeof KIND_TEXT {
  if (isWidgetPane(pane)) {
    return 'widget';
  }
  return isAndroidWidgetPane(pane)
    ? 'appWidgets'
    : launcherPaneKind(pane) ?? 'site';
}

export function PaneMap({
  config,
  selectedId,
  onSelect,
  edit,
  notify,
}: {
  config: Config;
  selectedId: string;
  onSelect: (paneId: string) => void;
  edit: (change: (config: Config) => Config | null) => void;
  notify: (text: string, tone?: 'info' | 'error') => void;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** The cell whose add menu is open, or 'off' for the menu of a new off-map pane. */
  const [adding, setAdding] = useState<MapCell | 'off' | null>(null);
  const reachable = reachablePanes(config);
  const onMap = mapPanes(config);
  const xs = onMap.map(pane => pane.at.x);
  const ys = onMap.map(pane => pane.at.y);
  const offMap = config.panes.filter(pane => pane.at === null);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1;
  const maxY = Math.max(...ys) + 1;

  const add = (pane: PaneSpec) => {
    edit(current => putPane(current, pane));
    onSelect(pane.id);
    setAdding(null);
  };

  const drop = (to: MapCell | null) => {
    setOver(null);
    if (dragged === null) {
      return;
    }
    const next = movePane(config, dragged, to);
    if (next === null) {
      const pane = config.panes.find(candidate => candidate.id === dragged);
      if (pane !== undefined && isHomePane(pane)) {
        notify(
          'Home (0, 0) always needs a pane. Drop Home on another pane to swap the two.',
          'error',
        );
      }
    } else {
      edit(() => next);
    }
    setDragged(null);
  };

  const dragProps = (pane: PaneSpec) => ({
    draggable: true,
    onClick: () => onSelect(pane.id),
    onDragStart: (event: DragEvent) => {
      event.dataTransfer?.setData('text/plain', pane.id);
      setDragged(pane.id);
    },
    onDragEnd: () => {
      setDragged(null);
      setOver(null);
    },
  });
  const paneClass = (pane: PaneSpec) =>
    `map-cell pane ${paneKind(pane)}${
      pane.id === selectedId ? ' selected' : ''
    }${dragged === pane.id ? ' dragging' : ''}`;

  return (
    <>
      <div
        class="pane-map"
        style={{
          gridTemplateColumns: `repeat(${maxX - minX + 1}, var(--map-cell))`,
        }}
      >
        {Array.from(
          { length: maxY - minY + 1 },
          (_, rowIndex) => maxY - rowIndex,
        ).flatMap(y =>
          Array.from({ length: maxX - minX + 1 }, (__, colIndex) => {
            const x = minX + colIndex;
            const at = { x, y };
            const key = `${x},${y}`;
            const pane = paneAt(config, at);
            const dropProps = {
              onDragOver: (event: DragEvent) => {
                event.preventDefault();
                setOver(key);
              },
              onDragLeave: () =>
                setOver(current => (current === key ? null : current)),
              onDrop: (event: DragEvent) => {
                event.preventDefault();
                drop(at);
              },
            };
            if (pane === undefined) {
              const open = adding !== null && adding !== 'off' && adding.x === x && adding.y === y;
              return (
                <div
                  key={key}
                  class={`map-cell empty${over === key ? ' over' : ''}`}
                  {...dropProps}
                >
                  <button
                    type="button"
                    class="map-add"
                    aria-label={`Add a pane at ${x}, ${y}`}
                    data-tip={`Add a pane at ${x}, ${y}.`}
                    onClick={() => setAdding(open ? null : at)}
                  >
                    +
                  </button>
                  {open && <AddMenu at={at} add={add} />}
                </div>
              );
            }
            const kind = paneKind(pane);
            const home = isHomePane(pane);
            const lost = !reachable.has(pane.id);
            return (
              <button
                key={key}
                type="button"
                class={`${paneClass(pane)}${home ? ' home' : ''}${
                  over === key ? ' over' : ''
                }`}
                data-tip={`${pane.label} at ${x}, ${y}${
                  home ? ', Home: the Home button leads here' : ''
                }. Click to edit, drag to move.`}
                {...dragProps(pane)}
                {...dropProps}
              >
                <span class="map-label">
                  {pane.label === '' ? '(no name)' : pane.label}
                </span>
                <span class="map-kind">
                  {KIND_TEXT[kind]}
                  {home && ' · Home'}
                </span>
                {lost && (
                  <Sticker
                    tone="other"
                    tip="No swipe reaches this pane. Move it next to a pane that a swipe reaches."
                    tilt={-3}
                  >
                    Lost
                  </Sticker>
                )}
              </button>
            );
          }),
        )}
      </div>
      <div
        class={`off-map${over === 'off' ? ' over' : ''}`}
        onDragOver={(event: DragEvent) => {
          event.preventDefault();
          setOver('off');
        }}
        onDragLeave={() =>
          setOver(current => (current === 'off' ? null : current))
        }
        onDrop={(event: DragEvent) => {
          event.preventDefault();
          drop(null);
        }}
      >
        <div
          class="section-label"
          data-tip="Panes without a place on the map. They open only from a gesture, for example as a mini pane. Drop a pane here to take it off the map."
        >
          Off the map
        </div>
        {offMap.map(pane => (
          <button
            key={pane.id}
            type="button"
            class={paneClass(pane)}
            data-tip={`${pane.label}, off the map. Click to edit, drag to a cell to put it on the map.`}
            {...dragProps(pane)}
          >
            <span class="map-label">
              {pane.label === '' ? '(no name)' : pane.label}
            </span>
            <span class="map-kind">{KIND_TEXT[paneKind(pane)]}</span>
          </button>
        ))}
        <div class="map-cell empty">
          <button
            type="button"
            class="map-add"
            aria-label="Add a pane off the map"
            data-tip="Add a pane off the map."
            onClick={() => setAdding(adding === 'off' ? null : 'off')}
          >
            +
          </button>
          {adding === 'off' && <AddMenu at={null} add={add} />}
        </div>
      </div>
    </>
  );
}

/** The kinds of new pane, at `at` or off the map. */
function AddMenu({
  at,
  add,
}: {
  at: MapCell | null;
  add: (pane: PaneSpec) => void;
}) {
  return (
    <div class="menu map-menu" role="menu">
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(launcherPane('grid', at, newId('grid')))}
      >
        App grid
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(launcherPane('drawer', at, newId('drawer')))}
      >
        App list
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(launcherPane('search', at, newId('search')))}
      >
        Search
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(launcherPane('canvas', at, newId('canvas')))}
      >
        Canvas
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => {
          const site = newSitePane('https://example.com/', at, newId('site'));
          if (site !== null) {
            add(site);
          }
        }}
      >
        Website…
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(newWidgetPane(EXAMPLE_WIDGET, at, newId('widget')))}
      >
        Widget
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onClick={() => add(newAndroidWidgetPane(at, newId('appwidgets')))}
      >
        Android widgets
      </button>
    </div>
  );
}
