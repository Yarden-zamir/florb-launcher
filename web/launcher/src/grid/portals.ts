/**
 * The page side of portals (README R68): a portal tile is a clear box in the page, and the phone puts the pane's own
 * view behind the page at that box. The page reports each box whenever it changes (`portals`), and the phone answers
 * what each portal shows (`portalStates`).
 *
 * While a portal moves with the finger or resizes, the page shows a picture of it (`portalSnapshot`) and reports it
 * with `live: false`, so the phone hides the view. After the drop the page reports `live: true` at the new box, and it
 * keeps the picture until the phone says that the view drew there (`shown` with a `seq` of that report or later). So
 * the pane never shows twice and never shows an empty box.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Bounds, PortalBox, PortalState } from '../protocol';
import { call, onPortalEvent } from '../store';
import type { Shape } from './metrics';

/** A portal tile as the page shows it now. */
export type PortalPlace = { readonly itemId: string; readonly paneId: string; readonly shape: Shape };

export type PortalView = {
  /** What the phone shows there; null until it answers. */
  readonly state: PortalState | null;
  /** The picture to show over the box, or null. */
  readonly picture: string | null;
};

/** CSS pixels, rounded to a quarter pixel: the same box gives the same text, so the page reports only changes. */
function round(value: number): number {
  return Math.round(value * 4) / 4;
}

/** The boxes to report: `moving` portals that have a picture are not live. Pure, for the tests. */
export function portalBoxes(places: ReadonlyArray<PortalPlace>, moving: ReadonlySet<string>, pictures: ReadonlyMap<string, string>): PortalBox[] {
  return places.map(({ itemId, paneId, shape }) => ({
    itemId,
    paneId,
    x: round(shape.x),
    y: round(shape.y),
    width: round(shape.width),
    height: round(shape.height),
    radius: round(shape.radius),
    live: !(moving.has(itemId) && pictures.has(itemId)),
  }));
}

/** The parts of `boxes` (tiles that draw over the portals) that lie on a portal, rounded like the portal boxes (README R77). */
export function portalCovers(places: ReadonlyArray<PortalPlace>, boxes: ReadonlyArray<Bounds>): Bounds[] {
  return boxes.flatMap(box =>
    places.flatMap(({ shape }) => {
      const x = Math.max(box.x, shape.x);
      const y = Math.max(box.y, shape.y);
      const right = Math.min(box.x + box.width, shape.x + shape.width);
      const bottom = Math.min(box.y + box.height, shape.y + shape.height);
      return right > x && bottom > y ? [{ x: round(x), y: round(y), width: round(right - x), height: round(bottom - y) }] : [];
    }),
  );
}

/**
 * Reports `places` to the phone and follows its answers. `moving`: the portals that drag or resize now; they get a
 * picture. Returns what each portal shows, and `picture(itemId)` to ask for a picture ahead of a move (a long press).
 * `above`: the boxes of the tiles that draw over the portals; the phone sends a touch there to the page (README R77).
 */
export function usePortals(places: ReadonlyArray<PortalPlace>, moving: ReadonlySet<string>, above: ReadonlyArray<Bounds> = []): { view: (itemId: string) => PortalView; picture: (itemId: string) => void } {
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  const [states, setStates] = useState<{ readonly seq: number; readonly states: Readonly<Record<string, PortalState>> }>({ seq: 0, states: {} });
  /** The `seq` of the report that made each portal live again after a picture: the picture stays until then. */
  const [liveSince, setLiveSince] = useState<ReadonlyMap<string, number>>(new Map());
  const seq = useRef(0);
  const sent = useRef('');
  const wasLive = useRef(new Map<string, boolean>());
  const asked = useRef(new Set<string>());

  const boxes = portalBoxes(places, moving, pictures);
  const covers = portalCovers(places, above);
  const text = JSON.stringify({ boxes, covers });
  const latestCovers = useRef(covers);
  latestCovers.current = covers;
  const latest = useRef(boxes);
  latest.current = boxes;
  // Before the paint of the new boxes, so the phone moves its views in the same frame as far as it can.
  useLayoutEffect(() => {
    if (text === sent.current) {
      return;
    }
    const now = seq.current + 1;
    seq.current = now;
    sent.current = text;
    const back = new Map<string, number>();
    for (const box of latest.current) {
      if (box.live && wasLive.current.get(box.itemId) === false) {
        back.set(box.itemId, now);
      }
    }
    wasLive.current = new Map(latest.current.map(box => [box.itemId, box.live]));
    if (back.size > 0) {
      setLiveSince(current => new Map([...current, ...back]));
    }
    call({ type: 'portals', seq: now, items: latest.current, covers: latestCovers.current });
  }, [text]);

  useEffect(
    () =>
      onPortalEvent(event => {
        if (event.type === 'portalSnapshot') {
          asked.current.delete(event.itemId);
          const url = event.url;
          if (url === null) {
            return;
          }
          // Decoded first, so the picture never shows as an empty frame.
          const image = new Image();
          image.src = url;
          image
            .decode()
            .catch(() => undefined)
            .then(() => setPictures(current => new Map(current).set(event.itemId, url)));
          return;
        }
        setStates(current => (event.seq < current.seq ? current : { seq: event.seq, states: event.states }));
      }),
    [],
  );

  // A picture that covered a move goes once its portal is live again and the phone drew the view there. A picture of a
  // long press without a move stays for the next move; the next long press asks for a new one.
  useEffect(() => {
    const done = [...liveSince].filter(([itemId, since]) => !moving.has(itemId) && states.states[itemId] === 'shown' && states.seq >= since).map(([itemId]) => itemId);
    if (done.length > 0) {
      setPictures(current => new Map([...current].filter(([itemId]) => !done.includes(itemId))));
      setLiveSince(current => new Map([...current].filter(([itemId]) => !done.includes(itemId))));
    }
  }, [moving, states, liveSince]);

  const picture = useCallback(
    (itemId: string) => {
      if (!asked.current.has(itemId) && states.states[itemId] === 'shown') {
        asked.current.add(itemId);
        call({ type: 'portalSnapshot', itemId });
      }
    },
    [states],
  );
  // A portal that moves before the phone said that it shows: the long press got no picture for it.
  useEffect(() => {
    [...moving].filter(itemId => !pictures.has(itemId)).forEach(picture);
  }, [moving, pictures, picture]);

  return {
    view: itemId => {
      const state = states.states[itemId] ?? null;
      const live = boxes.find(box => box.itemId === itemId)?.live ?? true;
      const waiting = !live || state !== 'shown' || states.seq < (liveSince.get(itemId) ?? 0);
      return { state, picture: waiting ? pictures.get(itemId) ?? null : null };
    },
    picture,
  };
}
