import type { Box, Shape } from './metrics';
import type { PortalView } from './portals';

const NOTES = { elsewhere: 'Shown elsewhere', unavailable: 'Cannot show this pane here' } as const;

/**
 * A portal tile (README R68): a clear box with the tile's corner, where the phone shows the pane behind the page. While
 * the pane cannot show here, a note; while it moves or draws, its picture. The press is the tile's: it takes the long
 * press, and the phone gives taps and scrolls to the pane.
 */
export function PortalTile({
  name,
  showName,
  cells,
  shape,
  view,
  onPointerDown,
}: {
  name: string;
  showName: boolean;
  /** The tile's cells, where its element sits. */
  cells: Box;
  /** The pane's box, in the same pixels as `cells` (`portalBox`). */
  shape: Shape;
  view: PortalView;
  onPointerDown: (event: PointerEvent) => void;
}) {
  const note = view.state === 'elsewhere' || view.state === 'unavailable' ? NOTES[view.state] : null;
  return (
    <div class="tile portal" role="group" onPointerDown={onPointerDown} aria-label={name}>
      <div
        class={`portal-hole${note === null ? '' : ' note'}`}
        style={{ left: `${shape.x - cells.x}px`, top: `${shape.y - cells.y}px`, width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }}
      >
        {view.picture !== null && note === null && <img src={view.picture} alt="" />}
        {note !== null && <span>{note}</span>}
      </div>
      {showName && (
        <div class="label portal-label" dir="auto" style={{ top: `${shape.y - cells.y + shape.height + 4}px` }}>
          {name}
        </div>
      )}
    </div>
  );
}
