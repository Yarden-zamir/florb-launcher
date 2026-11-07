#!/usr/bin/env node
// Browser checks of the built launcher pages (web/launcher/dist) in headless Chromium. They cover page logic and
// layout that need no phone: a widget tile (README R38) and its menu, gesture picker and resize. The bundle loader,
// the native request filter and touches across native and web views stay emulator checks.
//
//   npm run build:web && node scripts/web-checks.mjs
//
// The pages run without the launcher: the browser bridge keeps the data in localStorage (web/launcher/src/bridge.ts).
// The phone serves a widget tile at Widget.TILE_ORIGIN with its policy as a header (Widget.kt); this script does the
// same with page.route.
//
// Known limit: playwright-core is not a dependency of this repo. The script loads it from FLORB_PLAYWRIGHT_CORE, by
// default the copy in ~/Github/tick3d/dev-api-proxy, with its cached chrome-headless-shell. Revisit when a second
// person or CI runs these checks: then add playwright-core as a dev dependency.
import { strict as assert } from 'node:assert';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'web/launcher/dist');
const corePath = process.env.FLORB_PLAYWRIGHT_CORE ?? join(homedir(), 'Github/tick3d/dev-api-proxy/node_modules/playwright-core');
const { chromium } = await import(pathToFileURL(join(corePath, 'index.mjs')).href);

/** The same text as `widgetPolicy` in web/launcher/src/widget.ts for a widget without hosts. */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
const WIDGET_HTML = '<!doctype html><style>html,body{margin:0;height:100%;background:transparent;color:#fff}</style><p style="margin:0">w</p>';
const MAGENTA = [255, 0, 255];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
/** A test wallpaper. Same origin, so the page's own policy (`default-src 'self'`) allows it. */
const WALLPAPER_CSS = 'html, body { background: rgb(255, 0, 255) !important; }';
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
  if (path === '/launcher/test-wallpaper.css') {
    response.writeHead(200, { 'content-type': 'text/css' }).end(WALLPAPER_CSS);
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
const address = server.address();
assert(address !== null && typeof address === 'object');
const base = `http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`;

/** Stored data with one widget tile of 2 × 2 at the top left of Home. */
const DATA = {
  grid: { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: false, lockLayout: false },
  'pane:home': { items: [{ id: 'w1', col: 0, row: 0, w: 2, h: 2, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } }] },
};

const browser = await chromium.launch();
const failures = [];
async function check(name, run) {
  try {
    await run();
    console.log(`ok: ${name}`);
  } catch (problem) {
    failures.push(name);
    console.error(`FAIL: ${name}\n  ${problem instanceof Error ? problem.message : String(problem)}`);
  }
}

async function openGrid(colorScheme) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme });
  // The top page only: the sandboxed widget frame has no storage (checked below).
  await context.addInitScript(data => {
    if (window === window.top) {
      localStorage.setItem('florb.launcher.data', data);
    }
  }, JSON.stringify(DATA));
  await context.route('https://tile.widget.florb.invalid/**', route =>
    route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Content-Security-Policy': POLICY }, body: WIDGET_HTML }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.locator('.tile.widget iframe').waitFor();
  // The wallpaper: the launcher pages are transparent, so any other colour under the tile is a box of the frame.
  await page.addStyleTag({ url: '/launcher/test-wallpaper.css' });
  return { page, context, errors };
}

/** The colour of the screen at a point: a 1 × 1 screenshot, a PNG with 8-bit RGB pixels after a filter byte. */
async function pixel(page, x, y) {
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

for (const colorScheme of ['light', 'dark']) {
  await check(`widget tile frame: sandbox, no touches, no box (${colorScheme})`, async () => {
    const { page, context, errors } = await openGrid(colorScheme);
    const frame = page.locator('.tile.widget iframe');
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await frame.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
    const widget = page.frames().find(candidate => candidate.url().startsWith('https://tile.widget.florb.invalid/'));
    assert(widget !== undefined, 'no widget frame');
    assert.equal(await widget.evaluate(() => origin), 'null');
    const storage = await widget.evaluate(() => {
      try {
        return String(localStorage.length);
      } catch (error) {
        return String(error);
      }
    });
    assert(storage.includes('SecurityError'), `the widget frame reads storage: ${storage}`);
    await page.waitForTimeout(300);
    const box = await frame.boundingBox();
    assert(box !== null && box.width > 100 && box.height > 100, 'the 2 × 2 tile has no size');
    assert.deepEqual(await pixel(page, Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)), MAGENTA);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

await check('widget tile: long press menu, one "Nothing" in the tap picker, resize', async () => {
  const { page, context, errors } = await openGrid('dark');
  const tile = page.locator('.tile.widget');
  const box = await tile.boundingBox();
  assert(box !== null);
  const longPress = async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(600);
    await page.mouse.up();
  };
  await longPress();
  const menu = page.locator('.menu');
  for (const label of ['Gestures…', 'Resize', 'Remove widget']) {
    await menu.getByText(label, { exact: true }).waitFor();
  }
  await menu.getByText('Gestures…', { exact: true }).click();
  await page.locator('.sheet').getByText('Tap', { exact: true }).click();
  await page.locator('.sheet').getByText('Open the app list', { exact: true }).waitFor();
  assert.equal(await page.locator('.sheet .row').getByText('Nothing', { exact: true }).count(), 1);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.tile.widget iframe').waitFor();
  await longPress();
  await page.locator('.menu').getByText('Resize', { exact: true }).click();
  const handle = page.locator('.resize-handle');
  await handle.waitFor();
  const start = await handle.boundingBox();
  assert(start !== null);
  const column = box.width / 2;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + column, start.y + start.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.getByText('3 × 2', { exact: false }).first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

await browser.close();
server.close();
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
