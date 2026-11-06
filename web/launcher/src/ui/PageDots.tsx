import type { MapPane } from '../protocol';

const DOT = 6;
const GAP = 5;

/** A small map of the pane map. The pane it sits on is the bright one; panes of other sites are square. */
export function PageDots({ panes, current, top }: { panes: ReadonlyArray<MapPane>; current: string; top: number }) {
  if (panes.length < 2) {
    return null;
  }
  const xs = panes.map(pane => pane.x);
  const ys = panes.map(pane => pane.y);
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const width = (Math.max(...xs) - minX + 1) * (DOT + GAP);
  const height = (maxY - Math.min(...ys) + 1) * (DOT + GAP);
  return (
    <div class="dots" style={{ top: `${top}px`, height: `${height}px` }}>
      <div style={{ position: 'relative', width: `${width}px`, height: `${height}px` }}>
        {panes.map(pane => (
          <span
            key={pane.id}
            class={`dot${pane.sameOrigin ? ' launcher' : ''}${pane.id === current ? ' current' : ''}`}
            style={{ left: `${(pane.x - minX) * (DOT + GAP)}px`, top: `${(maxY - pane.y) * (DOT + GAP)}px` }}
          />
        ))}
      </div>
    </div>
  );
}
