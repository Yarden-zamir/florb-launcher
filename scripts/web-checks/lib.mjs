/**
 * What the browser checks share: the server of the built pages, the browser, `check`, and the ways to open a page.
 *
 * `openPage` runs a page without the launcher: the browser bridge keeps the data in localStorage
 * (web/launcher/src/bridge.ts). `openPhone` gives a page the launcher's side of the bridge, to send it events and to
 * read its requests.
 */
import { strict as assert } from 'node:assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const dist = join(dirname(fileURLToPath(import.meta.url)), '../../web/launcher/dist');

/** The same text as `widgetPolicy` in web/launcher/src/widget.ts for a widget without hosts. */
export const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
/** A widget that draws almost nothing, and one that draws a card. */
export const WIDGET_HTML = '<!doctype html><style>html,body{margin:0;height:100%;background:transparent;color:#fff}</style><p style="margin:0">w</p>';
const CARD_WIDGET_HTML = '<!doctype html><style>html,body{margin:0;height:100%;background:transparent}div{height:100%;border-radius:20px;background:#3f51b5;color:#fff;font:600 22px system-ui;display:grid;place-items:center}</style><div>Widget</div>';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
/** Test wallpapers. Same origin, so the page's own policy (`default-src 'self'`) allows them. */
const WALLPAPERS = { '/launcher/test-wallpaper.css': 'rgb(255, 0, 255)', '/launcher/wallpaper-light.css': '#d9d4c7', '/launcher/wallpaper-dark.css': '#1d2340' };
/** The colour of test-wallpaper.css. */
export const MAGENTA = [255, 0, 255];
/** Screenshots of the checks, to look at the controls by eye. */
export const SHOTS = join(tmpdir(), 'florb-web-checks');
mkdirSync(SHOTS, { recursive: true });

const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
  if (WALLPAPERS[path] !== undefined) {
    response.writeHead(200, { 'content-type': 'text/css' }).end(`html, body { background: ${WALLPAPERS[path]} !important; }`);
    return;
  }
  const file = join(dist, path.slice('/launcher/'.length));
  if (!path.startsWith('/launcher/') || !file.startsWith(dist) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
export const origin = `http://127.0.0.1:${server.address().port}`;
export const HOME = 'grid.html#pane=home';

const browser = await chromium.launch().catch(problem => {
  console.error(`${problem instanceof Error ? problem.message : String(problem)}\nInstall the browser once: npx playwright-core install --only-shell chromium`);
  process.exit(1);
});

const checks = [];
/** The pages that the running check opened. */
const sessions = new AsyncLocalStorage();
/**
 * Adds a check. `runChecks` runs it with some others at the same time, so it must not share state with them. After it, no
 * page that it opened may have thrown an error, and all of them close.
 */
export function check(name, run) {
  checks.push({ name, run });
}

/** `CHECKS=<text>` runs only the checks whose name holds the text; `JOBS=<n>` sets how many run at the same time. */
export async function runChecks() {
  const only = process.env.CHECKS ?? '';
  const waiting = checks.filter(entry => entry.name.includes(only));
  let failed = 0;
  const work = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      try {
        await sessions.run([], async () => {
          try {
            await next.run();
            assert.deepEqual(sessions.getStore().flatMap(session => session.errors), [], 'errors on the page');
          } finally {
            await Promise.all(sessions.getStore().map(session => session.context.close()));
          }
        });
        console.log(`ok: ${next.name}`);
      } catch (problem) {
        failed++;
        console.error(`FAIL: ${next.name}\n  ${problem instanceof Error ? problem.stack : String(problem)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.JOBS ?? Math.min(6, Math.ceil(availableParallelism() / 2))) }, work));
  console.log(`screenshots: ${SHOTS}`);
  await browser.close();
  server.close();
  if (failed > 0) {
    console.error(`${failed} check(s) failed`);
    process.exitCode = 1;
  }
}

/** A window as large as a phone, with the widget tiles served as the phone serves them (Widget.kt). */
export async function newPage({ widgetHtml = CARD_WIDGET_HTML, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark', ...options });
  context.setDefaultTimeout(8000);
  await context.route('https://tile.widget.florb.invalid/**', route =>
    route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Content-Security-Policy': POLICY }, body: widgetHtml }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const session = { page, context, errors };
  sessions.getStore().push(session);
  return session;
}

/** Fills localStorage before the first load. A reload keeps what the page stored; a widget frame has no storage. */
export const fillStorage = (context, entries) =>
  context.addInitScript(values => {
    if (window === window.top && sessionStorage.getItem('florb.checks') === null) {
      sessionStorage.setItem('florb.checks', '1');
      for (const [key, value] of Object.entries(values)) {
        localStorage.setItem(key, JSON.stringify(value));
      }
    }
  }, entries);

/** A launcher page with this stored data, without the launcher. `options`: of the browser window (`newPage`). */
export async function openPage(file, data, options = {}) {
  const session = await newPage(options);
  await fillStorage(session.context, { 'florb.launcher.data': data });
  await session.page.goto(`${origin}/launcher/${file}`);
  await session.page.locator('.item, .drawer-slot, .canvas-item').first().waitFor();
  return session;
}

export const phoneApp = (name, change = {}) => ({ packageName: `sample.${name}`, label: name[0].toUpperCase() + name.slice(1), icon: '', ownIcon: '', hidden: false, ...change });

/** A launcher state as the phone gives it, with these changes. */
export const phoneState = change => ({
  protocol: 1,
  paneId: 'home',
  panes: [
    { id: 'home', label: 'Home', x: 0, y: 0, sameOrigin: true, kind: 'grid' },
    { id: 'drawer', label: 'App list', x: 0, y: -1, sameOrigin: true, kind: 'drawer' },
  ],
  offMap: [],
  apps: [],
  data: {},
  insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
  visible: true,
  theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
  recents: { access: false, apps: [], usage: {} },
  notifications: { access: false, counts: {} },
  access: { contacts: false, calendar: false, location: false },
  glance: {},
  focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
  ...change,
});

/**
 * A page with the launcher's side of the bridge. It answers `hello` with `hello` (else the start state), and each other
 * request with `answers[type]` or null, `replyAfter` ms later. `requests(type)`: what the page asked; `send(event)`: a launcher event.
 */
export async function openPhone(file, state, { hello = state, answers = {}, replyAfter = 0, beforeLoad = async () => undefined, ...options } = {}) {
  const session = await newPage(options);
  const { page, context } = session;
  await context.addInitScript(([start, replies, wait]) => {
    if (window !== window.top) {
      return;
    }
    window.__florbInit = start;
    window.__requests = [];
    const port = {
      onmessage: null,
      postMessage(text) {
        const request = JSON.parse(text);
        window.__requests.push(request);
        // At once, before the next frame: an answer can come before the effects of the first render run.
        const reply = () => window.__send({ type: 'reply', id: request.id, ok: true, value: replies[request.type] ?? null });
        if (wait === 0) {
          queueMicrotask(reply);
        } else {
          setTimeout(reply, wait);
        }
      },
    };
    window.florb = port;
    window.__send = event => port.onmessage?.({ data: JSON.stringify(event) });
  }, [state, { ...answers, hello }, replyAfter]);
  await beforeLoad(session);
  await page.goto(`${origin}/launcher/${file}`, { waitUntil: 'domcontentloaded' });
  return {
    ...session,
    send: event => page.evaluate(each => window.__send(each), event),
    requests: type => page.evaluate(kind => window.__requests.filter(request => kind === undefined || request.type === kind), type),
  };
}

/** A 1 × 1 PNG: the phone's answer for an icon file or a contact photo. */
export const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** The colour of the screen at a point: a 1 × 1 screenshot, a PNG with 8-bit RGB pixels after a filter byte. */
export async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  const data = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    if (type === 'IHDR') {
      assert.equal(png[at + 8 + 9], 2, 'the screenshot is not RGB');
    }
    if (type === 'IDAT') {
      data.push(png.subarray(at + 8, at + 8 + length));
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  return [raw[1], raw[2], raw[3]];
}

export const GRID = { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: true, lockLayout: false, folderDensity: 1.5 };
export const NINE = ['camera', 'chrome', 'clock', 'calendar', 'maps', 'photos', 'messages', 'phone', 'settings'].map(name => `sample.${name}`);
export const appItem = (id, col, row, name) => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: `sample.${name}` } });
export const folderItem = (id, col, row, w, h, apps) => ({ id, col, row, w, h, tile: { kind: 'folder', name: id, tiles: apps.map(name => ({ id: `${id}:${name}`, tile: { kind: 'app', packageName: name } })), overflow: 'preview' } });
export const dockOf = (...names) => names.map(name => ({ id: `dock:${name}`, tile: { kind: 'app', packageName: `sample.${name}` } }));
/** The Recent rule (web/launcher/src/rules/presets.ts) and a dynamic folder of it (README R70). */
export const RECENT_RULE = { match: 'all', conditions: [{ kind: 'used', days: 3 }], exclude: [], pinned: [], hidden: false, sort: { by: 'recent' }, limit: 20 };
export const dynamicTile = (name, rule = RECENT_RULE) => ({ kind: 'dynamic', name, rule, overflow: 'preview' });
export const RECENT = '.folder-wrap[aria-label="Dynamic folder Recent"]';

export const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('florb.launcher.data') ?? '{}'));

export async function longPressAt(page, x, y) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
}

export async function longPress(page, locator) {
  const box = await locator.boundingBox();
  assert(box !== null, 'nothing to press');
  await longPressAt(page, box.x + box.width / 2, box.y + box.height / 2);
}

/** Slots per row and per column of each folder tile: the distinct left and top edges of its app slots. */
export const folderSlotCounts = page =>
  page.locator('.folder-wrap').evaluateAll(folders =>
    folders.map(folder => {
      const rects = [...folder.querySelectorAll('.folder-slot')].map(slot => slot.getBoundingClientRect());
      return [new Set(rects.map(rect => Math.round(rect.left))).size, new Set(rects.map(rect => Math.round(rect.top))).size];
    }),
  );

/** The box and the corner radius of the first element of `selector`: the icon of a tile, a folder box, a drop place. */
export const shapeOf = (page, selector) =>
  page.locator(selector).first().evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) };
  });

/** The icon image of a tile view: the element that holds the icon shape. */
export const iconSelector = scope => `${scope} .icon, ${scope} .icon-letter`;

export function sameShape(a, b, what) {
  for (const key of ['x', 'y', 'width', 'height', 'radius']) {
    assert(Math.abs(a[key] - b[key]) < 1, `${what}: ${key} ${a[key].toFixed(1)} ≠ ${b[key].toFixed(1)}`);
  }
}

export const centreOf = async locator => {
  const box = await locator.boundingBox();
  assert(box !== null, 'nothing there');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** A long press on `from`, then a drag to `to` that rests there, so the drop place shows. The finger stays down. */
export async function holdAt(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.waitForTimeout(400);
}

export async function lift(page) {
  await page.mouse.up();
  await page.waitForTimeout(400);
}

/** The centre of a grid cell on the 412 × 915 page with GRID and the browser insets (metrics.ts): top 48, dock 82, bottom 22. */
export const cellCentre = (page, col, row) => ({ x: 8 + (col + 0.5) * (396 / 5), y: 48 + (row + 0.5) * ((915 - 48 - 82 - 22) / 7) });

/** The texts of the menu that a long press on `locator` opens. The menu closes after. */
export async function menuTexts(page, locator) {
  await longPress(page, locator);
  const texts = await page.locator('.menu button, .menu [role="menuitem"]').allTextContents();
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
  return texts.map(text => text.trim()).filter(text => text !== '');
}

/** The row of a sheet with this label, for its choice buttons. */
export const sheetRow = (page, label) => page.locator('.sheet .row', { has: page.locator('.row-label', { hasText: new RegExp(`^${label}$`) }) });

/** The names of the apps in the slots of the folder tile `scope`. */
export const slotNames = (page, scope) => page.locator(`${scope} .folder-slot`).evaluateAll(slots => slots.map(slot => slot.getAttribute('aria-label')));
/** The name of the open folder. */
export const overlayName = page => page.locator('.overlay:not(.leaving) .overlay-title').inputValue();
