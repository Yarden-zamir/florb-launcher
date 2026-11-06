import { useState } from 'preact/hooks';
import type { IconShape } from '../model';
import type { AppEntry } from '../protocol';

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
