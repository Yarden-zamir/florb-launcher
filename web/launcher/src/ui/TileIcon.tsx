/**
 * Icons of tiles of one cell (model.ts `IconTile`) and of search rows (README R46). Each icon fills a box of its size
 * from the first paint: an image that loads later shows over the letter or the app icon, so nothing moves.
 *
 * `privateImages`: the page may ask the phone for shortcut icons and contact photos (`shortcutIconAddress`,
 * `contactPhotoAddress`). Only the bundled pages get them. The layout editor passes false: it shows the app icon or a
 * letter instead.
 */
import { useState } from 'preact/hooks';
import type { IconShape, IconTile } from '../model';
import { contactPhotoAddress, shortcutIconAddress, type AppEntry } from '../protocol';
import { detailGlyph } from '../search/chips';
import { Icon, radius } from './Icon';

/** The share of the icon size that the app badge of a shortcut takes. */
const BADGE_PART = 0.42;

function box(size: number) {
  return { width: `${size}px`, height: `${size}px` };
}

/** A letter or a sign in the icon shape. */
export function GlyphIcon({ glyph, size, shape }: { glyph: string; size: number; shape: IconShape | 'round' }) {
  const corner = shape === 'round' ? size / 2 : radius(shape, size);
  return (
    <div class={`icon-letter glyph-icon${shape === 'round' ? ' round' : ''}`} style={{ ...box(size), borderRadius: `${corner}px`, fontSize: `${size * 0.42}px` }}>
      {glyph}
    </div>
  );
}

/** The shortcut's own icon with a small badge of its app, else the app icon. */
export function ShortcutIcon(props: {
  packageName: string;
  shortcutId: string;
  app: AppEntry | undefined;
  size: number;
  shape: IconShape;
  privateImages: boolean;
}) {
  const { packageName, shortcutId, app, size, shape, privateImages } = props;
  const [failed, setFailed] = useState(false);
  if (!privateImages || failed) {
    return <Icon app={app} size={size} shape={shape} badge={null} />;
  }
  const badge = Math.round(size * BADGE_PART);
  return (
    <span class="icon-box" style={box(size)}>
      <img class="icon" src={shortcutIconAddress(packageName, shortcutId)} style={{ ...box(size), borderRadius: `${radius(shape, size)}px` }} alt="" draggable={false} decoding="async" onError={() => setFailed(true)} />
      <span class="shortcut-badge">
        <Icon app={app} size={badge} shape={shape} />
      </span>
    </span>
  );
}

/**
 * The contact's photo over a round letter: the letter stays when there is no photo. `badge`: the sign of a detail's
 * action (README R55), in the corner where a shortcut has its app.
 */
export function ContactIcon({ lookupKey, name, size, privateImages, badge }: { lookupKey: string; name: string; size: number; privateImages: boolean; badge?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span class="icon-box" style={box(size)}>
      <GlyphIcon glyph={name.slice(0, 1).toLocaleUpperCase()} size={size} shape="round" />
      {privateImages && !failed && (
        <img class="icon overlay-image round-image" src={contactPhotoAddress(lookupKey)} style={box(size)} alt="" draggable={false} decoding="async" onError={() => setFailed(true)} />
      )}
      {badge !== undefined && (
        <span class="shortcut-badge detail-badge" style={{ ...box(Math.round(size * BADGE_PART)), fontSize: `${Math.round(size * BADGE_PART * 0.62)}px` }}>
          {badge}
        </span>
      )}
    </span>
  );
}

/** An https image over a letter, for search providers: no referrer goes with the request. */
export function RemoteIcon({ src, letter, size, shape = 'rounded' }: { src: string | undefined; letter: string; size: number; shape?: IconShape }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span class="icon-box" style={box(size)}>
      <GlyphIcon glyph={letter} size={size} shape={shape} />
      {src !== undefined && failed !== src && (
        <img class="icon overlay-image" src={src} style={{ ...box(size), borderRadius: `${radius(shape, size)}px` }} alt="" draggable={false} decoding="async" referrerpolicy="no-referrer" onError={() => setFailed(src)} />
      )}
    </span>
  );
}

export const LINK_GLYPH = '↗';

/** The icon of a tile of one cell. */
export function TileIcon(props: {
  tile: IconTile;
  apps: ReadonlyMap<string, AppEntry>;
  size: number;
  shape: IconShape;
  privateImages: boolean;
  /** Apps only: the notification badge (ui/Icon.tsx). */
  badge?: string | null;
}) {
  const { tile, apps, size, shape, privateImages, badge } = props;
  switch (tile.kind) {
    case 'unknown':
      return <Icon app={undefined} size={size} shape={shape} />;
    case 'app':
      return <Icon app={apps.get(tile.packageName)} size={size} shape={shape} badge={badge} />;
    case 'shortcut':
      return <ShortcutIcon packageName={tile.packageName} shortcutId={tile.shortcutId} app={apps.get(tile.packageName)} size={size} shape={shape} privateImages={privateImages} />;
    case 'contact':
      return (
        <ContactIcon
          lookupKey={tile.lookupKey}
          name={tile.label}
          size={size}
          privateImages={privateImages}
          {...(tile.detail === undefined ? {} : { badge: detailGlyph(tile.detail.kind, tile.detail.action) })}
        />
      );
    case 'link':
      // A site's icon (README R61) over the link sign, which stays when the image does not load.
      return tile.icon === undefined ? <GlyphIcon glyph={LINK_GLYPH} size={size} shape={shape} /> : <RemoteIcon src={tile.icon} letter={LINK_GLYPH} size={size} shape={shape} />;
  }
}
