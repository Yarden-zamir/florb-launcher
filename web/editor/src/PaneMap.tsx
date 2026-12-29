/**
 * The page map: every pane at its position, and under it the off-map panes (README R56). Drag a pane to move it; a pane
 * in the target cell takes its old place. Drag a pane to Off the map to take it off, or an off-map pane to a cell. An
 * arrow key moves the focused pane by one cell.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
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
import { putPane, type Edit } from './layout';
import { paneLabel } from './names';
import { showPopover, Sticker } from './ui';

const KIND_TEXT = { grid: 'Grid', drawer: 'App list', search: 'Search', canvas: 'Canvas', site: 'Website', widget: 'Widget', appWidgets: 'Android widgets' } as const;

export function paneKind(pane: PaneSpec): keyof typeof KIND_TEXT {
  return isWidgetPane(pane) ? 'widget' : isAndroidWidgetPane(pane) ? 'appWidgets' : launcherPaneKind(pane) ?? 'site';
}

/** The kinds of new pane, at a cell or off the map. */
const NEW_PANES: ReadonlyArray<readonly [text: string, make: (at: MapCell | null) => PaneSpec | null]> = [
  ['App grid', at => launcherPane('grid', at, newId('grid'))],
  ['App list', at => launcherPane('drawer', at, newId('drawer'))],
  ['Search', at => launcherPane('search', at, newId('search'))],
  ['Canvas', at => launcherPane('canvas', at, newId('canvas'))],
  ['Website…', at => newSitePane('https://example.com/', at, newId('site'))],
  ['Widget', at => newWidgetPane(EXAMPLE_WIDGET, at, newId('widget'))],
  ['Android widgets', at => newAndroidWidgetPane(at, newId('appwidgets'))],
];

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

export function PaneMap({ config, selectedId, onSelect, edit, notify }: { config: Config; selectedId: string; onSelect: (paneId: string) => void; edit: Edit; notify: (text: string, tone?: 'info' | 'error') => void }) {
  const [dragged, setDragged] = useState<string | null>(null);
  /** The key of the place under a drag. */
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const reachable = reachablePanes(config);
  const onMap = mapPanes(config);
  const xs = onMap.map(pane => pane.at.x);
  const ys = onMap.map(pane => pane.at.y);
  const columns = range(Math.min(...xs) - 1, Math.max(...xs) + 1);
  const rows = range(Math.min(...ys) - 1, Math.max(...ys) + 1).reverse();

  // A wide map scrolls sideways: the selected pane starts in the middle of it.
  useEffect(() => {
    const cell = scroller.current?.querySelector<HTMLElement>('.selected');
    if (scroller.current !== null && cell != null) {
      scroller.current.scrollLeft = cell.offsetLeft - (scroller.current.clientWidth - cell.offsetWidth) / 2;
    }
  }, [selectedId, columns.length]);

  /** The pane that an arrow key moved: its button is a new one in the new cell, and takes the focus again. */
  const movedByKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (movedByKey.current !== null) {
      scroller.current?.querySelector<HTMLElement>(`[data-pane="${CSS.escape(movedByKey.current)}"]`)?.focus();
      movedByKey.current = null;
    }
  }, [config]);

  const add = (pane: PaneSpec) => {
    edit(current => putPane(current, pane));
    onSelect(pane.id);
  };

  const move = (pane: PaneSpec, to: MapCell | null) => {
    if (movePane(config, pane.id, to) !== null) {
      edit(current => movePane(current, pane.id, to));
    } else if (isHomePane(pane)) {
      notify('Home (0, 0) always needs a pane. Drop Home on another pane to swap the two.', 'error');
    }
  };

  const dropProps = (key: string, at: MapCell | null) => ({
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setOver(key);
    },
    onDragLeave: () => setOver(current => (current === key ? null : current)),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      const pane = config.panes.find(candidate => candidate.id === dragged);
      setOver(null);
      setDragged(null);
      if (pane !== undefined) {
        move(pane, at);
      }
    },
  });

  const paneButton = (pane: PaneSpec, tip: string, key: string = pane.id, drop = {}) => (
    <button
      key={key}
      type="button"
      class={`map-cell pane ${paneKind(pane)}${isHomePane(pane) ? ' home' : ''}${pane.id === selectedId ? ' selected' : ''}${dragged === pane.id ? ' dragging' : ''}${over === key ? ' over' : ''}`}
      aria-pressed={pane.id === selectedId}
      data-pane={pane.id}
      data-tip={tip}
      draggable
      onClick={() => onSelect(pane.id)}
      onDragStart={(event: DragEvent) => {
        event.dataTransfer?.setData('text/plain', pane.id);
        setDragged(pane.id);
      }}
      onDragEnd={() => {
        setDragged(null);
        setOver(null);
      }}
      onKeyDown={(event: KeyboardEvent) => {
        const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
        if (by !== undefined && pane.at !== null) {
          event.preventDefault();
          movedByKey.current = pane.id;
          move(pane, { x: pane.at.x + by[0], y: pane.at.y + by[1] });
        }
      }}
      {...drop}
    >
      <span class="map-label">{paneLabel(pane)}</span>
      <span class="map-kind">
        {KIND_TEXT[paneKind(pane)]}
        {isHomePane(pane) && ' · Home'}
      </span>
      {pane.at !== null && !reachable.has(pane.id) && (
        <Sticker tone="other" tip="No swipe reaches this pane. Move it next to a pane that a swipe reaches." tilt={-3}>
          Lost
        </Sticker>
      )}
    </button>
  );

  return (
    <>
      <div class="map-scroll" ref={scroller}>
        <div class="pane-map" style={{ gridTemplateColumns: `repeat(${columns.length}, var(--map-cell))` }}>
          {rows.flatMap(y =>
            columns.map(x => {
              const key = `${x},${y}`;
              const pane = paneAt(config, { x, y });
              return pane === undefined ? (
                <AddCell key={key} at={{ x, y }} place={`at ${x}, ${y}`} over={over === key} add={add} drop={dropProps(key, { x, y })} />
              ) : (
                paneButton(pane, `${paneLabel(pane)} at ${x}, ${y}${isHomePane(pane) ? ', Home: the Home button leads here' : ''}. Click to edit, drag or press an arrow key to move.`, key, dropProps(key, { x, y }))
              );
            }),
          )}
        </div>
      </div>
      <div class={`off-map${over === 'off' ? ' over' : ''}`} {...dropProps('off', null)}>
        <div class="section-label" data-tip="Panes without a place on the map. They open only from a gesture, for example as a mini pane. Drop a pane here to take it off the map.">
          Off the map
        </div>
        {config.panes.filter(pane => pane.at === null).map(pane => paneButton(pane, `${paneLabel(pane)}, off the map. Click to edit, drag to a cell to put it on the map.`))}
        <AddCell at={null} place="off the map" over={false} add={add} />
      </div>
    </>
  );
}

/** An empty cell: + opens the menu of new panes. */
function AddCell({ at, place, over, add, drop }: { at: MapCell | null; place: string; over: boolean; add: (pane: PaneSpec) => void; drop?: object }) {
  const [menu, setMenu] = useState<{ readonly left: string; readonly top?: string; readonly bottom?: string } | null>(null);
  return (
    <div class={`map-cell empty${over ? ' over' : ''}`} {...drop}>
      <button
        type="button"
        class="map-add"
        aria-label={`Add a pane ${place}`}
        aria-expanded={menu !== null}
        data-tip={`Add a pane ${place}.`}
        onClick={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const left = `${Math.min(box.left + 6, window.innerWidth - 180)}px`;
          setMenu(box.bottom + 260 < window.innerHeight ? { left, top: `${box.bottom - 6}px` } : { left, bottom: `${window.innerHeight - box.top - 6}px` });
        }}
      >
        +
      </button>
      {menu !== null && (
        <div class="menu" role="menu" popover="auto" ref={showPopover} style={menu} onToggle={event => event.newState === 'closed' && setMenu(null)}>
          {NEW_PANES.map(([text, make], index) => (
            <button
              key={text}
              type="button"
              class="menu-item"
              role="menuitem"
              autofocus={index === 0}
              onClick={() => {
                const pane = make(at);
                setMenu(null);
                if (pane !== null) {
                  add(pane);
                }
              }}
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
