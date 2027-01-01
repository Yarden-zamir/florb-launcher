/**
 * Widgets (README R38): small web pages whose HTML lives in the layout, so no site hosts them. A widget is a whole pane
 * (`PaneSpec.widget`, src/config.ts) or a tile on an app grid (`WidgetTile`, model.ts).
 *
 * A widget never gets the launcher bridge, the stored data or any other private data. It loads nothing from the
 * network unless `hosts` names the host. `widgetPolicy` is the Content Security Policy for both forms; `Widget.kt`
 * builds the same policy for widget panes. Change both together.
 *
 * Plain TypeScript without DOM types: React Native, the server and the tests use it too.
 */
import { isObject } from '../../../src/util';
import { keep } from './keep';
import { LAUNCHER_ORIGIN } from './protocol';

export type Widget = {
  /** The whole page: HTML with inline CSS and scripts. */
  readonly html: string;
  /** Host names or `*.domain` patterns that the widget can load from over https. Empty: no network. */
  readonly hosts: ReadonlyArray<string>;
};

export const WIDGET_LIMITS = { html: 50_000, hosts: 20 } as const;

/** The domain of the widget panes' own origins (`Widget.kt`). A widget cannot list it. */
export const WIDGET_DOMAIN = 'widget.florb.invalid';
/** Where the phone serves the widget tiles of the bundled grid pages (`Widget.TILE_ORIGIN`). */
export const WIDGET_TILE_ORIGIN = `https://tile.${WIDGET_DOMAIN}`;

const LABEL_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-';

function isLabel(label: string): boolean {
  return label.length >= 1 && label.length <= 63 && [...label].every(char => LABEL_CHARS.includes(char)) && !label.startsWith('-') && !label.endsWith('-');
}

/**
 * A lower-case host name, or `*.` and a host name. Only these characters can go into the policy, so a host cannot add
 * a directive. The launcher's own host and the widget domain are not allowed.
 */
export function isWidgetHost(pattern: string): boolean {
  const host = pattern.startsWith('*.') ? pattern.slice(2) : pattern;
  const own = [LAUNCHER_ORIGIN.slice('https://'.length), WIDGET_DOMAIN];
  if (own.some(name => host === name || host.endsWith(`.${name}`) || name.endsWith(`.${host}`))) {
    return false;
  }
  return host.length <= 253 && host.split('.').every(isLabel);
}

/** Checks a widget. `fail` throws with the first problem. */
export function parseWidget(value: unknown, what: string, fail: (message: string) => never): Widget {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const { html, hosts } = value;
  if (typeof html !== 'string' || html.length > WIDGET_LIMITS.html) {
    fail(`${what}.html is not text of at most ${WIDGET_LIMITS.html} characters`);
  }
  if (!Array.isArray(hosts) || hosts.length > WIDGET_LIMITS.hosts) {
    fail(`${what}.hosts is not a list of at most ${WIDGET_LIMITS.hosts} hosts`);
  }
  hosts.forEach((host, index) => {
    if (typeof host !== 'string' || !isWidgetHost(host)) {
      fail(`${what}.hosts[${index}] is not a lower-case host name or *.domain, or it is a host of Florb`);
    }
  });
  return keep(value, { html, hosts: hosts as string[] });
}

/** The Content Security Policy of a widget: inline code only, and https loads only from `hosts`. */
export function widgetPolicy(hosts: ReadonlyArray<string>): string {
  const sources = hosts.map(host => ` https://${host}`).join('');
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${sources}`,
    `style-src 'unsafe-inline'${sources}`,
    `img-src data: blob:${sources}`,
    `font-src data:${sources}`,
    `media-src data: blob:${sources}`,
    `connect-src${sources === '' ? " 'none'" : sources}`,
    "frame-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}

/**
 * The address of a widget tile's frame on the phone: the launcher serves the tile's HTML there with the policy as a
 * header (`Widget.kt`). `v` changes with the widget, so a changed widget loads again.
 */
export function widgetTileSrc(paneId: string, itemId: string, widget: Widget): string {
  return `${WIDGET_TILE_ORIGIN}/${encodeURIComponent(paneId)}/${encodeURIComponent(itemId)}?v=${textHash(widget.html + '\n' + widget.hosts.join(' '))}`;
}

/** A short tag that changes with the text (a polynomial hash). Not a security check. */
export function textHash(text: string): string {
  let value = 7;
  for (let index = 0; index < text.length; index++) {
    value = (value * 31 + text.charCodeAt(index)) % 2_147_483_647;
  }
  return value.toString(36);
}

/**
 * A widget as a `data:` document with its policy in front of its HTML, for a page that has no policy of its own (the
 * layout editor). A `data:` frame takes the policy of the page around it too, so the phone's grid page cannot use it
 * (`widgetTileSrc`). The frame needs `sandbox="allow-scripts"`. An HTML policy can only add limits, so the widget's
 * own markup cannot remove this one.
 */
export function widgetFrameSrc(widget: Widget): string {
  const policy = widgetPolicy(widget.hosts).split('"').join('&quot;');
  const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${widget.html}`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(page)}`;
}

/** The example widget: a clock with the date. A new widget starts with it. */
export const EXAMPLE_WIDGET: Widget = {
  hosts: [],
  html: `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; height: 100%; background: transparent; color: #fff; font-family: sans-serif; }
  body { display: grid; place-content: center; text-align: center; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); }
  #time { font-size: min(22vw, 50vh); font-weight: 700; line-height: 1; letter-spacing: -0.03em; }
  #date { font-size: min(6vw, 14vh); opacity: 0.85; }
</style>
<div id="time"></div>
<div id="date"></div>
<script>
  function tick() {
    var now = new Date();
    document.getElementById('time').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    document.getElementById('date').textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()));
  }
  tick();
</script>
`,
};
