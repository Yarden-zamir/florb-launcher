/** The page map: every pane at its position. Drag a pane to move it; a pane in the target cell takes its old place. */
import { useState } from 'preact/hooks';
import { isAndroidWidgetPane, isWidgetPane, launcherPane, launcherPaneKind, newAndroidWidgetPane, newId, newSitePane, newWidgetPane, paneAt, reachablePanes, type Config, type MapCell, type PaneSpec } from '../../../src/config';
import { EXAMPLE_WIDGET } from '../../launcher/src/widget';
import { movePane, putPane } from './layout';
import { Sticker } from './ui';

const KIND_TEXT = { grid: 'Grid', drawer: 'App list', search: 'Search', site: 'Website', widget: 'Widget', appWidgets: 'Android widgets' } as const;

export function paneKind(pane: PaneSpec): keyof typeof KIND_TEXT {
  if (isWidgetPane(pane)) {
    return 'widget';
  }
  return isAndroidWidgetPane(pane) ? 'appWidgets' : launcherPaneKind(pane) ?? 'site';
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
  const [adding, setAdding] = useState<MapCell | null>(null);
  const reachable = reachablePanes(config);
  const xs = config.panes.map(pane => pane.at.x);
  const ys = config.panes.map(pane => pane.at.y);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1;
  const maxY = Math.max(...ys) + 1;

  const add = (pane: PaneSpec) => {
    edit(current => putPane(current, pane));
    onSelect(pane.id);
    setAdding(null);
  };

  const drop = (to: MapCell) => {
    setOver(null);
    if (dragged === null) {
      return;
    }
    const next = movePane(config, dragged, to);
    if (next === null) {
      const pane = config.panes.find(candidate => candidate.id === dragged);
      if (pane !== undefined && pane.at.x === 0 && pane.at.y === 0) {
        notify('Home (0, 0) always needs a pane. Drop Home on another pane to swap the two.', 'error');
      }
    } else {
      edit(() => next);
    }
    setDragged(null);
  };

  return (
    <div class="pane-map" style={{ gridTemplateColumns: `repeat(${maxX - minX + 1}, var(--map-cell))` }}>
      {Array.from({ length: maxY - minY + 1 }, (_, rowIndex) => maxY - rowIndex).flatMap(y =>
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
            onDragLeave: () => setOver(current => (current === key ? null : current)),
            onDrop: (event: DragEvent) => {
              event.preventDefault();
              drop(at);
            },
          };
          if (pane === undefined) {
            const open = adding?.x === x && adding.y === y;
            return (
              <div key={key} class={`map-cell empty${over === key ? ' over' : ''}`} {...dropProps}>
                <button type="button" class="map-add" data-tip={`Add a pane at ${x}, ${y}.`} onClick={() => setAdding(open ? null : at)}>
                  +
                </button>
                {open && (
                  <div class="menu map-menu" role="menu">
                    <button type="button" class="menu-item" role="menuitem" onClick={() => add(launcherPane('grid', at, newId('grid')))}>
                      App grid
                    </button>
                    <button type="button" class="menu-item" role="menuitem" onClick={() => add(launcherPane('drawer', at, newId('drawer')))}>
                      App list
                    </button>
                    <button type="button" class="menu-item" role="menuitem" onClick={() => add(launcherPane('search', at, newId('search')))}>
                      Search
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
                    <button type="button" class="menu-item" role="menuitem" onClick={() => add(newWidgetPane(EXAMPLE_WIDGET, at, newId('widget')))}>
                      Widget
                    </button>
                    <button type="button" class="menu-item" role="menuitem" onClick={() => add(newAndroidWidgetPane(at, newId('appwidgets')))}>
                      Android widgets
                    </button>
                  </div>
                )}
              </div>
            );
          }
          const kind = paneKind(pane);
          const home = x === 0 && y === 0;
          const lost = !reachable.has(pane.id);
          return (
            <button
              key={key}
              type="button"
              draggable
              class={`map-cell pane ${kind}${pane.id === selectedId ? ' selected' : ''}${home ? ' home' : ''}${over === key ? ' over' : ''}${dragged === pane.id ? ' dragging' : ''}`}
              data-tip={`${pane.label} at ${x}, ${y}${home ? ', Home: the Home button leads here' : ''}. Click to edit, drag to move.`}
              onClick={() => onSelect(pane.id)}
              onDragStart={(event: DragEvent) => {
                event.dataTransfer?.setData('text/plain', pane.id);
                setDragged(pane.id);
              }}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
              {...dropProps}
            >
              <span class="map-label">{pane.label === '' ? '(no name)' : pane.label}</span>
              <span class="map-kind">
                {KIND_TEXT[kind]}
                {home && ' · Home'}
              </span>
              {lost && (
                <Sticker tone="other" tip="No swipe reaches this pane. Move it next to a pane that a swipe reaches." tilt={-3}>
                  Lost
                </Sticker>
              )}
            </button>
          );
        }),
      )}
    </div>
  );
}
