import { useEffect, useState } from 'preact/hooks';
import { changesEveryMinute, liveLayers, untilNextChange } from '../liveIcons';
import { useLiveIconsVisible } from './liveVisibility';
import type { IconShape } from '../model';
import type { AppEntry, LiveIcon } from '../protocol';

/** Corner radius of an icon shape, as a part of the icon size. */
const RADIUS: Record<IconShape, number> = { circle: 0.5, squircle: 0.32, rounded: 0.22, square: 0.06 };

export function radius(shape: IconShape, size: number): number {
  return RADIUS[shape] * size;
}

/** The notification dot over the top-right corner of an icon or a folder: '' for a dot, else a count (badges.ts). */
export function Badge({ text, size }: { text: string; size: number }) {
  return (
    <span class={`badge${text === '' ? '' : ' count'}`} style={{ '--icon': `${size}px` }}>
      {text}
    </span>
  );
}

/**
 * An app icon in the icon shape. The launcher picked the icon through the active icon pack; when that file does not
 * load, the app's own icon shows, and without any image a tile with the first letter.
 *
 * With `badge` (null or a badge text), the icon sits in a box that can hold the notification dot. A caller that shows
 * dots always passes it, so the image never mounts again when a dot comes or goes.
 */
export function Icon({ app, size, shape, badge }: { app: AppEntry | undefined; size: number; shape: IconShape; badge?: string | null }) {
  const image = <IconImage app={app} size={size} shape={shape} />;
  if (badge === undefined) {
    return image;
  }
  return (
    <span class="icon-box" style={{ width: `${size}px`, height: `${size}px` }}>
      {image}
      {badge !== null && <Badge text={badge} size={size} />}
    </span>
  );
}

function IconImage({ app, size, shape }: { app: AppEntry | undefined; size: number; shape: IconShape }) {
  const [failed, setFailed] = useState<ReadonlyArray<string>>([]);
  const style = { width: `${size}px`, height: `${size}px`, borderRadius: `${radius(shape, size)}px` };
  if (app?.live !== undefined && !failed.includes(LIVE)) {
    return <LiveIconImage live={app.live} style={style} onError={() => setFailed(list => [...list, LIVE])} />;
  }
  const source = app === undefined ? '' : [app.icon, app.ownIcon].find(uri => uri !== '' && !failed.includes(uri)) ?? '';
  if (source === '') {
    return (
      <div class="icon-letter" style={{ ...style, fontSize: `${size * 0.42}px` }}>
        {(app?.label ?? '?').charAt(0).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      class="icon"
      src={source}
      style={style}
      alt=""
      draggable={false}
      decoding="async"
      onError={() => setFailed(list => [...list, source])}
    />
  );
}

/** A key in `failed` of `IconImage`: the live icon did not draw, so the static icon shows. */
const LIVE = 'live:';

/**
 * The time that live icons show, shared by all of them on the page. It moves on at the next minute or midnight, and
 * only while the pane is on screen; a pane that comes back on screen shows the time at once.
 */
function useNow(everyMinute: boolean): Date {
  const visible = useLiveIconsVisible();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!visible) {
      return;
    }
    let timer = 0;
    const tick = () => {
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(tick, untilNextChange(everyMinute, current) + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, [visible, everyMinute]);
  return now;
}

/** A live icon (README R36): its images, stacked and turned; a clock's hands turn around the centre. */
function LiveIconImage({ live, style, onError }: { live: LiveIcon; style: Record<string, string>; onError: () => void }) {
  const now = useNow(changesEveryMinute(live));
  let layers;
  try {
    layers = liveLayers(live, now);
  } catch (problem) {
    if (problem instanceof RangeError) {
      // A calendar pack without an image for today: the static icon shows.
      onError();
      return null;
    }
    throw problem;
  }
  return (
    <span class="icon live-icon" style={style}>
      {layers.map((layer, index) => (
        <img
          key={index}
          src={layer.src}
          alt=""
          draggable={false}
          decoding="sync"
          style={layer.rotate === 0 ? undefined : { transform: `rotate(${layer.rotate}deg)` }}
          onError={onError}
        />
      ))}
    </span>
  );
}
