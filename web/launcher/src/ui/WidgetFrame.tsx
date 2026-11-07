/**
 * A widget (README R38) in a sandboxed frame: scripts only (`sandbox="allow-scripts"`), so it gets an opaque origin and
 * reaches neither this page, the bridge nor any storage. `src` is `widgetTileSrc` on the phone and `widgetFrameSrc` in
 * the layout editor (widget.ts). It takes no touches: the tile around it takes the taps, long presses and drags.
 */
export function WidgetFrame({ src, title }: { src: string; title: string }) {
  return <iframe class="widget-frame" src={src} sandbox="allow-scripts" title={title} referrerpolicy="no-referrer" tabIndex={-1} />;
}
