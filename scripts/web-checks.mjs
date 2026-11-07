#!/usr/bin/env node
// Browser checks of the built launcher pages (web/launcher/dist) in headless Chromium. They cover page logic and
// layout that need no phone: a widget tile (README R38) and its menu, gesture picker and resize; search recents, row icons
// and Add to Home (R45 to R47). The bundle loader,
// the native request filter and touches across native and web views stay emulator checks.
//
//   npm run build:web && node scripts/web-checks.mjs
//
// The pages run without the launcher: the browser bridge keeps the data in localStorage (web/launcher/src/bridge.ts).
// The phone serves a widget tile at Widget.TILE_ORIGIN with its policy as a header (Widget.kt); this script does the
// same with page.route.
//
// playwright-core is a dev dependency. It starts chrome-headless-shell from the Playwright browser cache. Install that
// browser once for the pinned version: npx playwright-core install --only-shell chromium
import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'web/launcher/dist');

/** The same text as `widgetPolicy` in web/launcher/src/widget.ts for a widget without hosts. */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
const WIDGET_HTML = '<!doctype html><style>html,body{margin:0;height:100%;background:transparent;color:#fff}</style><p style="margin:0">w</p>';
const MAGENTA = [255, 0, 255];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
/** A test wallpaper. Same origin, so the page's own policy (`default-src 'self'`) allows it. */
const WALLPAPER_CSS = 'html, body { background: rgb(255, 0, 255) !important; }';
/** A light and a dark wallpaper for the screenshots of the controls. */
const PLAIN_WALLPAPERS = { '/launcher/wallpaper-light.css': '#d9d4c7', '/launcher/wallpaper-dark.css': '#1d2340' };
/** Screenshots of the checks, to look at the controls by eye. */
const SHOTS = join(tmpdir(), 'florb-web-checks');
mkdirSync(SHOTS, { recursive: true });
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
  if (path === '/launcher/test-wallpaper.css') {
    response.writeHead(200, { 'content-type': 'text/css' }).end(WALLPAPER_CSS);
    return;
  }
  const plain = PLAIN_WALLPAPERS[path];
  if (plain !== undefined) {
    response.writeHead(200, { 'content-type': 'text/css' }).end(`html, body { background: ${plain} !important; }`);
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

const browser = await chromium.launch().catch(problem => {
  console.error(`${problem instanceof Error ? problem.message : String(problem)}\nInstall the browser once: npx playwright-core install --only-shell chromium`);
  process.exit(1);
});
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

// --- App grid: folder slots (R40), live reflow (R42), icon size of one app (R41), the same app twice (R43) ---------

const GRID = { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: true, lockLayout: false, folderDensity: 1.5 };
const NINE = ['camera', 'chrome', 'clock', 'calendar', 'maps', 'photos', 'messages', 'phone', 'settings'].map(name => `sample.${name}`);
const appItem = (id, col, row, name) => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: `sample.${name}` } });
const folderItem = (id, col, row, w, h, apps) => ({ id, col, row, w, h, tile: { kind: 'folder', name: id, apps, overflow: 'preview' } });

/** A launcher page with this stored data, in a phone-sized window. */
async function openPage(file, data, colorScheme = 'dark') {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme });
  await context.addInitScript(stored => {
    if (sessionStorage.getItem('florb.checks') === null) {
      sessionStorage.setItem('florb.checks', '1');
      localStorage.setItem('florb.launcher.data', stored);
    }
  }, JSON.stringify(data));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/${file}`);
  await page.locator('.item, .drawer-slot').first().waitFor();
  return { page, context, errors };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('florb.launcher.data') ?? '{}'));

async function longPressAt(page, x, y) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
}

async function longPress(page, locator) {
  const box = await locator.boundingBox();
  assert(box !== null, 'nothing to press');
  await longPressAt(page, box.x + box.width / 2, box.y + box.height / 2);
}

/** Slots per row and per column of each folder tile: the distinct left and top edges of its app slots. */
const folderSlotCounts = page =>
  page.locator('.folder-wrap').evaluateAll(folders =>
    folders.map(folder => {
      const rects = [...folder.querySelectorAll('.folder-slot')].map(slot => slot.getBoundingClientRect());
      return [new Set(rects.map(rect => Math.round(rect.left))).size, new Set(rects.map(rect => Math.round(rect.top))).size];
    }),
  );

await check('folder slots follow the span and the density, at every row count (R40)', async () => {
  for (const rows of [4, 7, 10]) {
    const { page, context, errors } = await openPage('grid.html#pane=home', {
      grid: { ...GRID, rows },
      'pane:home': { items: [folderItem('square', 0, 0, 2, 2, NINE), folderItem('tall', 3, 0, 1, 2, NINE.slice(0, 3))] },
    });
    assert.deepEqual(await folderSlotCounts(page), [[3, 3], [1, 3]], `${rows} rows`);
    const icons = await page.locator('.folder-wrap .icon, .folder-wrap .icon-letter').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
    assert(icons.every(width => width > 0 && width <= 54), `icons of ${rows} rows: ${icons}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
  const { page, context } = await openPage('grid.html#pane=home', { grid: { ...GRID, folderDensity: 2 }, 'pane:home': { items: [folderItem('square', 0, 0, 2, 2, NINE)] } });
  assert.deepEqual(await folderSlotCounts(page), [[4, 3]], 'density 2: 4 × 4 slots, 9 apps fill 3 rows');
  await context.close();
});

await check('fewer rows move the bottom app at once, with the sheet open; the old count gives the layout back (R42)', async () => {
  const items = [appItem('low', 1, 6, 'camera'), appItem('top', 0, 0, 'chrome'), folderItem('pair', 3, 5, 2, 2, NINE.slice(2, 6))];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: ['sample.phone'], 'pane:home': { items } });
  const before = await stored(page);
  await longPressAt(page, 206, 300);
  await page.locator('.menu').getByText('Grid settings', { exact: true }).click();
  const low = page.locator('.tile[aria-label="Camera"]');
  const lowBefore = await low.boundingBox();
  await page.getByLabel('Less Rows').click();
  await page.waitForTimeout(300);
  const lowAfter = await low.boundingBox();
  assert(await page.locator('.sheet').isVisible(), 'the sheet closed');
  assert(lowBefore !== null && lowAfter !== null && lowAfter.y < lowBefore.y, 'the bottom app did not move up at once');
  const smaller = await stored(page);
  assert.equal(smaller.grid.rows, 6);
  assert.deepEqual(smaller['pane:home'].items.find(item => item.id === 'low'), { ...items[0], row: 5 });
  assert.deepEqual(smaller['pane:home'].items.find(item => item.id === 'pair'), { ...items[2], row: 4 });
  assert(smaller.reflow !== undefined, 'no reflow base');
  await page.getByLabel('More Rows').click();
  const back = await stored(page);
  assert.equal(back.grid.rows, 7);
  assert.deepEqual([back['pane:home'], back.dock, back.reflow], [before['pane:home'], before.dock, undefined]);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('icon size of one app: live while the slider moves, stored on release, inside its cell (R41)', async () => {
  const items = [appItem('big', 1, 1, 'camera'), appItem('next', 2, 1, 'chrome'), appItem('below', 1, 2, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: ['sample.phone'], 'pane:home': { items } });
  const tile = page.locator('.tile[aria-label="Camera"]');
  const icon = tile.locator('.icon, .icon-letter').first();
  const neighbours = async () => Promise.all(['Chrome', 'Clock'].map(label => page.locator(`.tile[aria-label="${label}"]`).boundingBox()));
  const around = await neighbours();
  const start = await icon.boundingBox();
  await longPress(page, tile);
  await page.locator('.menu').getByText('Icon size…', { exact: true }).click();
  const slider = page.locator('.scale-bar input');
  await slider.evaluate(input => {
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const live = await icon.boundingBox();
  assert(start !== null && live !== null && live.width > start.width * 1.2, `no live change: ${start?.width} → ${live?.width}`);
  assert.equal((await stored(page))['pane:home'].items[0].iconScale, undefined, 'stored before release');
  await slider.evaluate(input => input.dispatchEvent(new Event('change', { bubbles: true })));
  assert.equal((await stored(page))['pane:home'].items[0].iconScale, 1.5);
  const cell = await page.locator('.item', { has: tile }).boundingBox();
  assert(cell !== null && live.x >= cell.x && live.x + live.width <= cell.x + cell.width && live.y + live.height <= cell.y + cell.height, 'the icon leaves its cell');
  assert.deepEqual(await neighbours(), around, 'a neighbour moved');
  await page.locator('.scale-bar').getByText('Done', { exact: true }).click();
  await longPress(page, page.locator('.dock [aria-label="Phone"]'));
  await page.locator('.menu').getByText('Icon size…', { exact: true }).click();
  await slider.fill('0.75');
  assert.deepEqual((await stored(page)).dockIconScales, { 'sample.phone': 0.75 });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Add to Home adds the same app again, and both copies show (R43)', async () => {
  const { page, context, errors } = await openPage('drawer.html', { grid: GRID, 'pane:home': { items: [appItem('first', 0, 0, 'camera')] } });
  for (let copy = 0; copy < 2; copy++) {
    await longPress(page, page.locator('.drawer-slot[aria-label="Camera"]'));
    await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  }
  const copies = (await stored(page))['pane:home'].items.filter(item => item.tile.packageName === 'sample.camera');
  assert.equal(copies.length, 3);
  assert.equal(new Set(copies.map(item => `${item.col},${item.row}`)).size, 3);
  await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  assert.equal(await page.locator('.tile[aria-label="Camera"]').count(), 3);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a folder box covers the app icons of its cells, and its name lines up with app names (R48)', async () => {
  for (const [columns, rows, folderDensity, showLabels] of [[5, 7, 1.5, true], [4, 6, 1, true], [6, 9, 2, true], [5, 7, 1.5, false]]) {
    const items = [
      appItem('one', 0, 0, 'camera'),
      folderItem('wide', 1, 0, 2, 1, NINE.slice(0, 5)),
      folderItem('small', 3, 0, 1, 1, NINE.slice(0, 4)),
      folderItem('tall', 0, 1, 1, 3, NINE.slice(0, 4)),
      appItem('beside', 1, 3, 'chrome'),
    ];
    const { page, context, errors } = await openPage('grid.html#pane=home', { grid: { ...GRID, columns, rows, folderDensity, showLabels, dockEnabled: false }, 'pane:home': { items } });
    const rect = locator => locator.boundingBox();
    const appIcon = await rect(page.locator('.tile[aria-label="Camera"] .icon, .tile[aria-label="Camera"] .icon-letter').first());
    const nextIcon = await rect(page.locator('.tile[aria-label="Chrome"] .icon, .tile[aria-label="Chrome"] .icon-letter').first());
    const cellW = (412 - 16) / columns;
    const boxes = await page.locator('.folder-wrap > .folder-box').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    const [wide, tall] = boxes;
    const small = await rect(page.locator('.tile[aria-label="Folder small"] .folder-box'));
    const near = (a, b, what) => assert(Math.abs(a - b) < 1, `${columns}×${rows}, density ${folderDensity}: ${what} ${a} ≠ ${b}`);
    near(small.width, appIcon.width, '1 × 1 width');
    near(small.y, appIcon.y, '1 × 1 top');
    near(wide.y, appIcon.y, '2 × 1 top');
    near(wide.height, appIcon.height, '2 × 1 height');
    near(wide.x, appIcon.x + cellW, '2 × 1 left');
    near(wide.x + wide.width, appIcon.x + cellW * 2 + appIcon.width, '2 × 1 right');
    near(tall.x, appIcon.x, '1 × 3 left');
    near(tall.width, appIcon.width, '1 × 3 width');
    near(tall.y + tall.height, nextIcon.y + nextIcon.height, '1 × 3 bottom');
    if (showLabels) {
      const labelTops = await page.locator('.label').evaluateAll(labels => Object.fromEntries(labels.map(label => [label.textContent, Math.round(label.getBoundingClientRect().top)])));
      assert.equal(labelTops.wide, labelTops.Camera, `${columns}×${rows}: the 2 × 1 name is not on the app name line`);
      assert.equal(labelTops.small, labelTops.Camera, `${columns}×${rows}: the 1 × 1 name is not on the app name line`);
      assert.equal(labelTops.tall, labelTops.Chrome, `${columns}×${rows}: the 1 × 3 name is not on the name line of its last row`);
    } else {
      assert.equal(await page.locator('.label').count(), 0);
    }
    // The apps inside keep the density slots (R40): 2 × 1 at density d has floor(2d) slots across.
    const across = await page.locator('.folder-wrap').first().evaluate(folder => new Set([...folder.querySelectorAll('.folder-slot')].map(slot => Math.round(slot.getBoundingClientRect().left))).size);
    assert.equal(across, Math.min(5, Math.floor(2 * folderDensity)), 'slots across the 2 × 1 folder');
    await page.screenshot({ path: join(SHOTS, `folder-box-${columns}x${rows}-${folderDensity}${showLabels ? '' : '-nolabels'}.png`), clip: { x: 0, y: 0, width: 412, height: 470 } });
    assert.deepEqual(errors, []);
    await context.close();
  }
});


// --- Search: recent results (R45), row icons (R46), Add to Home (R47) ------------------------------------------

/** A 1 × 1 PNG: the phone's answer for a shortcut icon or a contact photo. */
const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const SAMPLE_RECENTS = [
  { kind: 'web', query: 'pizza' },
  { kind: 'contact', key: 'sample-dana', name: 'Dana Levi' },
  { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'New incognito tab' },
  { kind: 'app', packageName: 'sample.camera' },
  { kind: 'provider', paneId: 'groceries', providerName: 'Groceries', item: { id: 'milk', title: 'Milk' } },
];

/** The search pane with this stored data and these recent results. The phone's private images answer with `DOT_PNG`. */
async function openSearch(data, recents) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await context.addInitScript(
    ([stored, list]) => {
      if (sessionStorage.getItem('florb.checks') === null) {
        sessionStorage.setItem('florb.checks', '1');
        localStorage.setItem('florb.launcher.data', stored);
        localStorage.setItem('florb.search.recents', list);
      }
    },
    [JSON.stringify(data), JSON.stringify(recents)],
  );
  const asked = [];
  await context.route('https://appassets.androidplatform.net/private/**', route => {
    asked.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG });
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => message.text().startsWith('florb (browser):') && requests.push(message.text()));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/search.html#pane=search`);
  return { page, context, errors, asked, requests };
}

const rowTitles = page => page.locator('.search-row .search-title').allTextContents();
const rowBoxes = page => page.locator('.search-row').evaluateAll(rows => rows.map(row => [row.getBoundingClientRect().top, row.getBoundingClientRect().height, row.querySelector('.search-icon')?.getBoundingClientRect().width ?? 0, row.querySelector('.search-icon')?.getBoundingClientRect().height ?? 0]));

await check('search with an empty query shows the recent results with their icons; a typed query moves no row (R45, R46)', async () => {
  const { page, context, errors, asked } = await openSearch({ grid: GRID }, SAMPLE_RECENTS);
  await page.locator('.search-row').first().waitFor();
  // The icon boxes in the first frame that has rows, before any image loads.
  const first = await rowBoxes(page);
  assert(first.every(([, height, width, iconHeight]) => height === 56 && width === 36 && iconHeight === 36), `icon boxes: ${JSON.stringify(first)}`);
  assert.deepEqual(await rowTitles(page), ['pizza', 'Dana Levi', 'New incognito tab', 'Camera', 'Milk']);
  await page.waitForFunction(() => [...document.querySelectorAll('.search-row img.icon')].every(image => image.complete));
  assert.equal(await page.locator('.search-row', { hasText: 'New incognito tab' }).locator('.shortcut-badge').count(), 1, 'no app badge on the shortcut icon');
  assert(asked.includes('/private/shortcut/sample.chrome/incognito') && asked.includes('/private/contact/sample-dana'), `private images: ${asked}`);
  await page.screenshot({ path: join(SHOTS, 'search-recents.png') });
  const [top] = await rowBoxes(page);
  await page.locator('input.search').fill('c');
  await page.locator('.search-row.top').waitFor();
  const [typed] = await rowBoxes(page);
  assert.deepEqual(typed, top, 'the first row moved when the query came');
  await page.screenshot({ path: join(SHOTS, 'search-typed.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('opening a result puts it first once; long press removes one recent result or all (R45)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, SAMPLE_RECENTS);
  await page.locator('input.search').fill('cam');
  await page.locator('.search-row', { hasText: 'Camera' }).first().click();
  await page.locator('input.search').waitFor();
  await page.waitForFunction(() => document.querySelector('input.search')?.value === '');
  assert.deepEqual((await rowTitles(page)).slice(0, 2), ['Camera', 'pizza']);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('florb.search.recents') ?? '[]'));
  assert.equal(stored.length, SAMPLE_RECENTS.length, 'a result is in the list twice');
  await longPress(page, page.locator('.search-row', { hasText: 'pizza' }));
  await page.locator('.menu').getByText('Remove from recent', { exact: true }).click();
  assert.deepEqual(await rowTitles(page), ['Camera', 'Dana Levi', 'New incognito tab', 'Milk']);
  await longPress(page, page.locator('.search-row', { hasText: 'Milk' }));
  await page.locator('.menu').getByText('Clear all recent', { exact: true }).click();
  assert.equal(await page.locator('.search-row').count(), 0);
  assert(await page.locator('.search-hint').isVisible(), 'no hint after Clear');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('long press on a search result adds it to Home: app, shortcut, contact, web search, provider link; a sum has no menu (R47)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID, 'pane:home': { items: [] } }, []);
  const add = async (query, title) => {
    await page.locator('input.search').fill(query);
    const row = page.locator('.search-row', { has: page.locator('.search-title', { hasText: new RegExp(`^${title}$`) }) });
    await row.first().waitFor();
    await longPress(page, row.first());
    await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  };
  await add('camera', 'Camera');
  await add('incog', 'New incognito tab');
  await add('dana', 'Dana Levi');
  await add('weather', 'weather');
  await add('milk', 'Milk');
  await page.locator('input.search').fill('2+2');
  await longPress(page, page.locator('.search-row.top'));
  assert.equal(await page.locator('.menu').count(), 0, 'a sum has a menu');
  const items = (await stored(page))['pane:home'].items;
  assert.deepEqual(
    items.map(item => item.tile),
    [
      { kind: 'app', packageName: 'sample.camera' },
      { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'New incognito tab' },
      { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi' },
      { kind: 'link', url: 'https://www.google.com/search?q=weather', label: 'weather' },
      { kind: 'link', url: 'https://groceries.example/list#milk', label: 'Milk' },
    ],
  );
  assert.equal(new Set(items.map(item => `${item.col},${item.row}`)).size, 5);
  // The new tiles on the grid: names, icons, a tap that opens them, a long press menu.
  await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  for (const label of ['Camera', 'New incognito tab', 'Dana Levi', 'weather', 'Milk']) {
    const icon = await page.locator(`.tile[aria-label="${label}"] .icon, .tile[aria-label="${label}"] .icon-letter`).first().boundingBox();
    assert(icon !== null && icon.width === 54 && icon.height === 54, `${label}: icon ${JSON.stringify(icon)}`);
  }
  await page.screenshot({ path: join(SHOTS, 'home-new-tiles.png') });
  await page.locator('.tile[aria-label="weather"]').click();
  await page.waitForTimeout(100);
  assert(requests.some(text => text.includes('openLinkTile') && text.includes(items[3].id)), `no openLinkTile: ${requests}`);
  await longPress(page, page.locator('.tile[aria-label="Dana Levi"]'));
  await page.locator('.menu').getByText('Remove', { exact: true }).click();
  assert.equal((await stored(page))['pane:home'].items.length, 4);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Add to Home from search on a full Home says so and adds nothing (R47)', async () => {
  const full = Array.from({ length: GRID.columns * GRID.rows }, (_, index) => appItem(`a${index}`, index % GRID.columns, Math.floor(index / GRID.columns), 'clock'));
  const { page, context, errors } = await openSearch({ grid: GRID, 'pane:home': { items: full } }, []);
  await page.locator('input.search').fill('weather');
  await longPress(page, page.locator('.search-row', { hasText: 'Search the web' }).first());
  await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  await page.locator('.notice', { hasText: 'Home is full' }).waitFor();
  assert.equal((await stored(page))['pane:home'].items.length, full.length);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const scheme of ['light', 'dark']) {
  await check(`resize handle: a white arc outside the corner, a large touch area, the dark card menu (${scheme} wallpaper)`, async () => {
    const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [folderItem('square', 1, 1, 2, 2, NINE)] } }, scheme);
    await page.addStyleTag({ url: `/launcher/wallpaper-${scheme}.css` });
    await longPress(page, page.locator('.folder-wrap > .label'));
    await page.locator('.menu .menu-icon').first().waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(SHOTS, `menu-${scheme}.png`) });
    await page.locator('.menu').getByText('Resize', { exact: true }).click();
    const handle = page.locator('.resize-handle');
    const hit = await handle.boundingBox();
    const frame = await page.locator('.resize-frame').boundingBox();
    assert(hit !== null && frame !== null);
    assert(hit.width >= 44 && hit.height >= 44, `touch area ${hit.width} × ${hit.height}`);
    const corner = { x: frame.x + frame.width, y: frame.y + frame.height };
    assert(Math.abs(hit.x + hit.width / 2 - corner.x) < 1 && Math.abs(hit.y + hit.height / 2 - corner.y) < 1, 'the handle is not on the corner');
    // The middle of the arc, on the corner's diagonal just outside the frame's round corner.
    const arc = await pixel(page, Math.round(corner.x - 1), Math.round(corner.y - 1));
    assert(arc.every(channel => channel > 225), `the arc is not white: ${arc}`);
    await page.screenshot({ path: join(SHOTS, `resize-${scheme}.png`), clip: { x: frame.x - 30, y: frame.y - 30, width: frame.width + 80, height: frame.height + 80 } });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
console.log(`screenshots: ${SHOTS}`);

await browser.close();
server.close();
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
