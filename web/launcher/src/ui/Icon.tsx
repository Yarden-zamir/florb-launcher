import { useState } from 'preact/hooks';
import type { IconShape } from '../model';
import type { AppEntry } from '../protocol';

/** Corner radius of an icon shape, as a part of the icon size. */
const RADIUS: Record<IconShape, number> = { circle: 0.5, squircle: 0.32, rounded: 0.22, square: 0.06 };

export function radius(shape: IconShape, size: number): number {
  return RADIUS[shape] * size;
}

/**
 * An app icon in the icon shape. The launcher picked the icon through the active icon pack; when that file does not
 * load, the app's own icon shows, and without any image a tile with the first letter.
 */
export function Icon({ app, size, shape }: { app: AppEntry | undefined; size: number; shape: IconShape }) {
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
