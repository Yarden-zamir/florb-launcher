#!/usr/bin/env node
// Browser checks of the built launcher pages (web/launcher/dist) in headless Chromium. They cover page logic and
// layout that need no phone: a widget tile (README R38) and its menu, gesture picker and resize; search recents, row icons
// and Add to Home (R45 to R47); portals (R68). The bundle loader,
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
const CARD_WIDGET_HTML = '<!doctype html><style>html,body{margin:0;height:100%;background:transparent}div{height:100%;border-radius:20px;background:#3f51b5;color:#fff;font:600 22px system-ui;display:grid;place-items:center}</style><div>Widget</div>';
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
/** `CHECKS=<text>` runs only the checks whose name holds the text. */
const only = process.env.CHECKS;
async function check(name, run) {
  if (only !== undefined && !name.includes(only)) {
    return;
  }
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
const folderItem = (id, col, row, w, h, apps) => ({ id, col, row, w, h, tile: { kind: 'folder', name: id, tiles: apps.map(name => ({ id: `${id}:${name}`, tile: { kind: 'app', packageName: name } })), overflow: 'preview' } });
const dockOf = (...names) => names.map(name => ({ id: `dock:${name}`, tile: { kind: 'app', packageName: `sample.${name}` } }));
/** The Recent rule (web/launcher/src/rules/presets.ts) and a dynamic folder of it (README R70). */
const RECENT_RULE = { match: 'all', conditions: [{ kind: 'used', days: 3 }], exclude: [], pinned: [], hidden: false, sort: { by: 'recent' }, limit: 20 };
const dynamicTile = (name, rule = RECENT_RULE) => ({ kind: 'dynamic', name, rule, overflow: 'preview' });
const RECENT = '.folder-wrap[aria-label="Dynamic folder Recent"]';

/** A launcher page with this stored data, in a phone-sized window. */
async function openPage(file, data, colorScheme = 'dark') {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme });
  await context.addInitScript(stored => {
    // The top page only: a sandboxed widget frame has no storage.
    if (window === window.top && sessionStorage.getItem('florb.checks') === null) {
      sessionStorage.setItem('florb.checks', '1');
      localStorage.setItem('florb.launcher.data', stored);
    }
  }, JSON.stringify(data));
  // Widget tiles: a card that shows, with the widget policy, like the phone serves them.
  await context.route('https://tile.widget.florb.invalid/**', route =>
    route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Content-Security-Policy': POLICY }, body: CARD_WIDGET_HTML }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/${file}`);
  await page.locator('.item, .drawer-slot, .canvas-item').first().waitFor();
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
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });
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
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });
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
  assert.deepEqual((await stored(page)).dock, [{ ...dockOf('phone')[0], iconScale: 0.75 }]);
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
    const folderRect = name => rect(page.locator(`.folder-wrap[aria-label="Folder ${name}"] > .folder-box`));
    const [wide, small, tall] = await Promise.all(['wide', 'small', 'tall'].map(folderRect));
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


// --- Tiles anywhere (R50), drop places (R51), recent apps like a folder (R31), folder rename (R52) ----------------

/** The box and the corner radius of the first element of `selector`: the icon of a tile, a folder box, a drop place. */
const shapeOf = (page, selector) =>
  page.locator(selector).first().evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) };
  });

/** The icon image of a tile view: the element that holds the icon shape. */
const iconSelector = scope => `${scope} .icon, ${scope} .icon-letter`;

function sameShape(a, b, what) {
  for (const key of ['x', 'y', 'width', 'height', 'radius']) {
    assert(Math.abs(a[key] - b[key]) < 1, `${what}: ${key} ${a[key].toFixed(1)} ≠ ${b[key].toFixed(1)}`);
  }
}

const centreOf = async locator => {
  const box = await locator.boundingBox();
  assert(box !== null, 'nothing there');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** A long press on `from`, then a drag to `to` that rests there, so the drop place shows. The finger stays down. */
async function holdAt(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.waitForTimeout(400);
}

async function lift(page) {
  await page.mouse.up();
  await page.waitForTimeout(400);
}

/** The centre of a grid cell on the 412 × 915 page with GRID and the browser insets (metrics.ts): top 48, dock 82, bottom 22. */
const cellCentre = (page, col, row) => ({ x: 8 + (col + 0.5) * (396 / 5), y: 48 + (row + 0.5) * ((915 - 48 - 82 - 22) / 7) });

await check('drop places have the box and the corner of what lands there: app, folder, new folder, dock, open folder (R51)', async () => {
  const items = [appItem('a', 0, 0, 'camera'), folderItem('f', 2, 0, 2, 1, NINE.slice(3, 6)), appItem('b', 0, 2, 'chrome'), appItem('c', 4, 6, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });

  // An app over a free cell: the drop place is its icon box with the icon corner.
  await holdAt(page, await centreOf(page.locator(iconSelector('.tile[aria-label="Camera"]')).first()), cellCentre(page, 1, 4));
  const appSlot = await shapeOf(page, '.drop-slot');
  await page.screenshot({ path: join(SHOTS, 'drop-app.png'), clip: { x: 0, y: 0, width: 412, height: 700 } });
  await lift(page);
  sameShape(appSlot, await shapeOf(page, iconSelector('.tile[aria-label="Camera"]')), 'app drop place');

  // A folder: the drop place is its folder box (README R48).
  await holdAt(page, await centreOf(page.locator('.folder-wrap[aria-label="Folder f"] > .label')), cellCentre(page, 1, 5));
  const folderSlot = await shapeOf(page, '.drop-slot');
  await page.screenshot({ path: join(SHOTS, 'drop-folder.png'), clip: { x: 0, y: 0, width: 412, height: 700 } });
  await lift(page);
  sameShape(folderSlot, await shapeOf(page, '.folder-wrap[aria-label="Folder f"] > .folder-box'), 'folder drop place');

  // An app on the centre of an app: the place is the box of the folder that the drop makes.
  await holdAt(page, await centreOf(page.locator(iconSelector('.tile[aria-label="Chrome"]')).first()), await centreOf(page.locator(iconSelector('.tile[aria-label="Camera"]')).first()));
  const mergeSlot = await shapeOf(page, '.drop-slot.merge');
  await page.screenshot({ path: join(SHOTS, 'drop-merge.png'), clip: { x: 0, y: 0, width: 412, height: 700 } });
  await lift(page);
  sameShape(mergeSlot, await shapeOf(page, '.folder-wrap[aria-label="Folder Folder"] > .folder-box'), 'new folder drop place');

  // An app over the dock: the place is the dock icon that it becomes.
  const dockY = (await centreOf(page.locator('.dock [aria-label="Phone"]'))).y;
  await holdAt(page, await centreOf(page.locator(iconSelector('.tile[aria-label="Clock"]')).first()), { x: 330, y: dockY });
  const dockSlot = await shapeOf(page, '.drop-slot');
  await lift(page);
  sameShape(dockSlot, await shapeOf(page, iconSelector('.dock [aria-label="Clock"]')), 'dock drop place');

  // A reorder in the open folder: the place is the icon box where the app lands.
  await page.locator('.folder-wrap[aria-label="Folder f"] > .label').click();
  await page.locator('.overlay').waitFor();
  const slots = page.locator('.overlay-slot');
  const firstLabel = await slots.first().getAttribute('aria-label');
  await holdAt(page, await centreOf(slots.first().locator('.icon, .icon-letter').first()), await centreOf(slots.nth(2)));
  const reorderSlot = await shapeOf(page, '.overlay .drop-slot');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, 'drop-reorder.png') });
  await lift(page);
  sameShape(reorderSlot, await shapeOf(page, iconSelector(`.overlay-slot[aria-label="${firstLabel}"]`)), 'open folder drop place');
  const folder = (await stored(page))['pane:home'].items.find(item => item.id === 'f');
  assert.equal(folder.tile.tiles[2].id, `f:${NINE[3]}`, 'the app did not land at the third place');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('shortcut, contact and link tiles go into folders and the dock, keep their ids, and open from there (R50)', async () => {
  const shortcut = { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'Incognito' };
  const contact = { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi' };
  const link = { kind: 'link', url: 'https://example.com/', label: 'Example' };
  const items = [
    { id: 'mix', col: 0, row: 0, w: 2, h: 1, tile: { kind: 'folder', name: 'Mix', overflow: 'preview', tiles: [{ id: 'c1', tile: contact }, { id: 'a1', tile: { kind: 'app', packageName: 'sample.maps' } }] } },
    { id: 's1', col: 3, row: 0, w: 1, h: 1, tile: shortcut },
  ];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, dock: [{ id: 'l1', tile: link }], 'pane:home': { items } });
  const requests = [];
  page.on('console', async message => requests.push(JSON.stringify(await Promise.all(message.args().map(arg => arg.jsonValue())))));
  assert.equal(await page.locator('.folder-wrap[aria-label="Folder Mix"] .folder-slot[aria-label="Dana Levi"]').count(), 1);
  await page.locator('.dock [aria-label="Example"]').click();
  await page.waitForTimeout(100);
  assert(requests.some(text => text.includes('"openLinkTile"') && text.includes('"l1"')), `no openLinkTile for l1: ${requests}`);
  // The shortcut on the folder: it joins with its id.
  await holdAt(page, await centreOf(page.locator(iconSelector('.tile[aria-label="Incognito"]')).first()), await centreOf(page.locator('.folder-wrap[aria-label="Folder Mix"] > .folder-box')));
  await lift(page);
  const mix = (await stored(page))['pane:home'].items.find(item => item.id === 'mix');
  assert.deepEqual(mix.tile.tiles.map(entry => entry.id), ['c1', 'a1', 's1']);
  // The contact from the folder into the dock.
  await holdAt(page, await centreOf(page.locator('.folder-slot[aria-label="Dana Levi"]')), { x: 120, y: (await centreOf(page.locator('.dock [aria-label="Example"]'))).y });
  await lift(page);
  assert.deepEqual((await stored(page)).dock.map(entry => entry.id).sort(), ['c1', 'l1']);
  await page.screenshot({ path: join(SHOTS, 'tiles-anywhere.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('the gesture picker offers "Open the last app", and the gesture asks the phone for it (R27, R60)', async () => {
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [appItem('maps', 0, 0, 'maps')] } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Gestures…', { exact: true }).click();
  const sheet = page.locator('.sheet');
  await sheet.getByText('Double-tap', { exact: true }).click();
  await sheet.getByText('Open the last app', { exact: true }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('florb.launcher.data') ?? '{}').gestures?.doubleTap?.kind === 'lastApp');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.mouse.dblclick(206, 500);
  await page.waitForTimeout(300);
  assert(requests.some(args => args[1]?.type === 'openLastApp'), `no openLastApp request: ${JSON.stringify(requests)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('the action editor sets "open a pane as a mini pane", and the gesture sends openMiniPane next to the icon (R57)', async () => {
  const items = [appItem('cal', 1, 2, 'calendar'), { ...appItem('maps', 3, 2, 'maps'), gestures: { tap: { kind: 'miniPane', paneId: 'drawer', width: 280, height: 220 } } }];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  const calendar = page.locator(iconSelector('.tile[aria-label="Calendar"]')).first();
  const at = await centreOf(calendar);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await page.locator('.menu').getByText('Gestures…', { exact: true }).click();
  const sheet = page.locator('.sheet');
  await sheet.getByText('Swipe up', { exact: true }).click();
  await sheet.getByText('Open a pane as a mini pane…', { exact: true }).click();
  // Panes on the map and off it, without this grid.
  assert.equal(await sheet.getByText('Calendar widgets', { exact: true }).count(), 1);
  assert.equal(await sheet.locator('.row-label').getByText('Apps', { exact: true }).count(), 1);
  await sheet.getByText('Calendar widgets', { exact: true }).click();
  await sheet.getByText('Medium', { exact: true }).click();
  await sheet.getByText('Open Calendar widgets as a mini pane', { exact: true }).waitFor();
  const cal = (await stored(page))['pane:home'].items.find(item => item.id === 'cal');
  assert.deepEqual(cal.gestures, { swipeUp: { kind: 'miniPane', paneId: 'calendar', width: 340, height: 400 } });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  // A tap on Maps runs its gesture: the card opens next to the icon.
  const maps = page.locator(iconSelector('.tile[aria-label="Maps"]')).first();
  const box = await maps.boundingBox();
  assert(box !== null);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  const sent = requests.map(args => args[1]).find(request => request?.type === 'openMiniPane');
  assert(sent !== undefined, `no openMiniPane: ${JSON.stringify(requests)}`);
  assert.equal(sent.paneId, 'drawer');
  assert.deepEqual([sent.width, sent.height], [280, 220]);
  assert(Math.abs(sent.anchor.x + sent.anchor.width / 2 - (box.x + box.width / 2)) < 2 && sent.anchor.width > 0, `the anchor is not the icon: ${JSON.stringify(sent.anchor)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('the recent apps look and act like a folder: the icon box, the density slots, a name; they open full screen (R31)', async () => {
  const items = [{ id: 'r', col: 0, row: 3, w: 2, h: 1, tile: dynamicTile('Recent') }, folderItem('Office', 2, 3, 1, 1, NINE.slice(0, 4)), appItem('calc', 3, 3, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const recents = await shapeOf(page, `${RECENT} > .folder-box`);
  const office = await shapeOf(page, '.folder-wrap[aria-label="Folder Office"] > .folder-box');
  const cellW = (412 - 16) / 5;
  assert(Math.abs(recents.y - office.y) < 1 && Math.abs(recents.height - office.height) < 1, 'not one icon high like the folder');
  assert(Math.abs(recents.width - (office.width + cellW)) < 1, `not two icons wide: ${recents.width}`);
  assert(recents.x + recents.width < office.x, 'the recent apps cover the folder next to them');
  assert(Math.abs(recents.radius - office.radius) < 0.5, 'another corner than the folder');
  // 2 × 1 at density 1.5: 3 slots; with 6 recent apps the last one opens the rest.
  assert.equal(await page.locator(`${RECENT} .folder-slot`).count(), 3);
  const labelTops = await page.locator('.label').evaluateAll(labels => Object.fromEntries(labels.map(label => [label.textContent, Math.round(label.getBoundingClientRect().top)])));
  assert.equal(labelTops.Recent, labelTops.Office, 'the name is not on the name line');
  await page.screenshot({ path: join(SHOTS, 'recents-tile.png'), clip: { x: 0, y: 360, width: 412, height: 130 } });
  await page.locator(`${RECENT} > .label`).click();
  await page.locator('.overlay').waitFor();
  assert.equal(await page.locator('.overlay-title').inputValue(), 'Recent');
  assert.equal(await page.locator('.overlay-slot').count(), 6);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'recents-open.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('rename in the open folder and the open recent apps: in place, Enter keeps, empty and Back keep the old name (R52)', async () => {
  const items = [folderItem('Office', 0, 0, 1, 1, NINE.slice(0, 4)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const title = page.locator('.overlay-title');
  const nameOf = async id => (await stored(page))['pane:home'].items.find(item => item.id === id).tile.name;
  for (const [id, open, name] of [['Office', '.folder-wrap[aria-label="Folder Office"]', 'Office'], ['r', `${RECENT} > .label`, 'Recent']]) {
    await page.locator(open).click();
    await title.waitFor();
    const before = await title.boundingBox();
    assert.equal(await title.getAttribute('readonly'), '', 'the name is a field before the tap');
    await title.click();
    assert.equal(await title.getAttribute('readonly'), null, 'the tap did not start the edit');
    assert(await title.evaluate(input => document.activeElement === input), 'the field has no focus');
    assert.deepEqual(await title.boundingBox(), before, 'the name moved or changed its size');
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(SHOTS, `rename-${id}.png`), clip: { x: 0, y: 0, width: 412, height: 420 } });
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Work');
    await page.keyboard.press('Enter');
    assert.equal(await nameOf(id), 'Work');
    assert.equal(await title.getAttribute('readonly'), '', 'Enter did not end the edit');
    await title.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    assert.equal(await nameOf(id), 'Work', 'an empty name replaced the name');
    assert.equal(await title.inputValue(), 'Work');
    await title.click();
    await page.keyboard.type('Gone');
    await page.keyboard.press('Escape');
    assert.equal(await nameOf(id), 'Work', 'Back kept the new name');
    assert.equal(await title.inputValue(), 'Work');
    assert(await page.locator('.overlay').isVisible(), 'Back closed the folder during the edit');
    // A tap outside the field during an edit keeps the name and leaves the folder open.
    await title.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(name);
    await page.mouse.click(206, 880);
    assert.equal(await nameOf(id), name);
    assert(await page.locator('.overlay').isVisible(), 'the tap that ended the edit closed the folder');
    await page.keyboard.press('Escape');
    await page.locator('.overlay').waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
  await context.close();
});

// --- Dynamic folders (R70) and tags (R71) ------------------------------------------------------------------------

const slotNames = (page, scope) => page.locator(`${scope} .folder-slot`).evaluateAll(slots => slots.map(slot => slot.getAttribute('aria-label')));

await check('Add dynamic folder: a preset fills itself, Edit rules changes it live, and nothing else moves (R70)', async () => {
  const items = [appItem('calc', 0, 0, 'clock'), folderItem('Office', 1, 0, 1, 1, NINE.slice(0, 4))];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const before = await page.locator('.item').evaluateAll(tiles => tiles.map(tile => tile.style.transform));
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Add dynamic folder…', { exact: true }).click();
  await page.locator('.sheet').getByText('Games', { exact: true }).click();
  const added = (await stored(page))['pane:home'].items.at(-1);
  assert.deepEqual([added.col, added.row, added.w, added.h], [0, 1, 5, 1]);
  assert.deepEqual(added.tile.rule.conditions, [{ kind: 'category', category: 'game' }]);
  const games = '.folder-wrap[aria-label="Dynamic folder Games"]';
  // The sample games (every third sample app), A to Z; 5 × 1 at density 1.5 has 7 slots.
  assert.deepEqual(await slotNames(page, games), ['Calendar', 'Camera', 'Messages', 'YouTube']);
  assert.deepEqual((await page.locator('.item').evaluateAll(tiles => tiles.map(tile => tile.style.transform))).slice(0, 2), before, 'another tile moved');
  const box = await shapeOf(page, `${games} > .folder-box`);
  await page.screenshot({ path: join(SHOTS, 'dynamic-games.png'), clip: { x: 0, y: 0, width: 412, height: 260 } });

  await longPress(page, page.locator(`${games} > .label`));
  await page.locator('.menu').getByText('Edit rules…', { exact: true }).click();
  const sheet = page.locator('.sheet');
  await sheet.waitFor();
  assert.equal(await sheet.locator('.rule-preview-icons > *').count(), 4);
  const previewBox = await sheet.locator('.rule-preview').boundingBox();
  await sheet.getByText('Newest install', { exact: true }).click();
  assert.deepEqual((await stored(page))['pane:home'].items.at(-1).tile.rule.sort, { by: 'installed' });
  // The sample apps install one after another: the first app is the newest.
  assert.deepEqual(await slotNames(page, games), ['Camera', 'Calendar', 'Messages', 'YouTube']);
  await sheet.getByLabel('Less At most').click();
  assert.equal((await stored(page))['pane:home'].items.at(-1).tile.rule.limit, 19);
  await sheet.getByText('Has notifications', { exact: true }).click();
  // Sample notifications: Camera and Clock; Camera is the game.
  assert.deepEqual(await slotNames(page, games), ['Camera']);
  // The sheet scrolls to the condition buttons; the preview keeps its size.
  const previewAfter = await sheet.locator('.rule-preview').boundingBox();
  // Whole pixels: the box can come back as 114.00001 after a layout pass, which is the same size on screen.
  assert.deepEqual([previewAfter?.width, previewAfter?.height].map(Math.round), [previewBox?.width, previewBox?.height].map(Math.round), 'the preview changed its size');
  sameShape(await shapeOf(page, `${games} > .folder-box`), box, 'the folder box after a rule change');
  await page.screenshot({ path: join(SHOTS, 'dynamic-rules.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

/** A focus mode (README R81): it hides one tile, swaps another, has its own dock and hides an app from the app list. */
const WORK_MODE = {
  id: 'work',
  name: 'Work',
  panes: {},
  grids: { home: { hide: ['phone'], swap: { calc: { kind: 'app', packageName: 'sample.gmail' } } } },
  dock: dockOf('drive'),
  hideApps: ['sample.youtube'],
};

await check('focus modes: the grid menu chips switch a mode in place; its tiles lock; the layout keeps every tile (R81)', async () => {
  const items = [appItem('calc', 0, 0, 'clock'), appItem('phone', 1, 0, 'phone'), appItem('maps', 2, 0, 'maps')];
  const data = { grid: GRID, 'pane:home': { items }, dock: dockOf('camera', 'chrome'), focus: { modes: [WORK_MODE] } };
  const { page, context, errors } = await openPage('grid.html#pane=home', data);
  const labels = () => page.locator('.item .tile').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));
  const dock = () => page.locator('.dock .press').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));
  assert.deepEqual(await labels(), ['Clock', 'Phone', 'Maps']);
  const mapsBefore = await page.locator('.item').nth(2).boundingBox();
  await longPressAt(page, 206, 600);
  const chips = page.locator('.menu .menu-chip');
  assert.deepEqual(await chips.allTextContents(), ['No mode', 'Work']);
  assert.equal(await chips.first().getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: join(SHOTS, 'focus-menu.png') });
  await chips.nth(1).click();
  await page.waitForFunction(() => document.querySelectorAll('.item').length === 2);
  assert.deepEqual(await labels(), ['Gmail', 'Maps']);
  assert.deepEqual(await dock(), ['Drive']);
  // Nothing else moves, and the layout keeps every tile and the dock.
  assert.deepEqual(await page.locator('.item').nth(1).boundingBox(), mapsBefore, 'a tile moved');
  assert.deepEqual((await stored(page))['pane:home'].items, items);
  assert.deepEqual((await stored(page)).dock, data.dock);
  await page.screenshot({ path: join(SHOTS, 'focus-work.png') });
  // The mode locks this grid: no Remove, and the grid menu says why.
  await longPress(page, page.locator('.item .tile').first());
  assert.equal(await page.locator('.menu').getByText('Remove', { exact: false }).count(), 0);
  await page.mouse.click(5, 5);
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Work changes these tiles. Turn it off to move them.', { exact: true }).waitFor();
  await page.locator('.menu .menu-chip').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.item').length === 3);
  assert.deepEqual(await labels(), ['Clock', 'Phone', 'Maps']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('focus modes: a mode hides the At a Glance tile like any tile, and the layout keeps it (R81)', async () => {
  const glance = { id: 'g', col: 0, row: 0, w: 5, h: 1, tile: { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' } };
  const quiet = { id: 'quiet', name: 'Quiet', panes: {}, grids: { home: { hide: ['g'], swap: {} } }, hideApps: [] };
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [glance, appItem('maps', 0, 2, 'maps')] }, focus: { modes: [quiet] } });
  await page.locator('.glance').waitFor();
  await longPressAt(page, 206, 600);
  await page.locator('.menu .menu-chip', { hasText: 'Quiet' }).click();
  await page.locator('.glance').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.item .tile[aria-label="Maps"]').count(), 1);
  assert.deepEqual((await stored(page))['pane:home'].items[0], glance);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('focus modes: the app list and its search leave out the apps of the mode, until "Show for 5 minutes" (R81)', async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  await context.addInitScript(stored => {
    if (sessionStorage.getItem('florb.checks') === null) {
      sessionStorage.setItem('florb.checks', '1');
      localStorage.setItem('florb.launcher.data', stored);
      localStorage.setItem('florb.focus', JSON.stringify({ mode: 'work', allowAppsUntil: null }));
    }
  }, JSON.stringify({ grid: GRID, focus: { modes: [WORK_MODE] } }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/drawer.html`);
  await page.locator('.drawer-slot').first().waitFor();
  const names = () => page.locator('.drawer-slot').evaluateAll(slots => slots.map(slot => slot.getAttribute('aria-label')));
  assert(!(await names()).includes('YouTube'), 'the mode did not hide YouTube');
  await page.locator('input.search').fill('you');
  assert.deepEqual(await names(), []);
  await page.locator('input.search').fill('');
  const note = page.locator('.focus-hidden');
  assert.equal((await note.locator('span').textContent())?.trim(), 'Work hides 1 app.');
  await page.screenshot({ path: join(SHOTS, 'focus-drawer.png') });
  await note.getByText('Show for 5 minutes', { exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.drawer-slot')].some(slot => slot.getAttribute('aria-label') === 'YouTube'));
  assert.equal(await note.count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('focus rules: with a rule, the grid menu offers Auto; a mode by hand holds until Auto (R82)', async () => {
  const night = { ...WORK_MODE, id: 'night', name: 'Night', grids: {}, dock: undefined, when: { match: 'all', conditions: [{ kind: 'charging' }] } };
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [appItem('maps', 0, 0, 'maps')] }, focus: { modes: [WORK_MODE, night] } });
  const chips = page.locator('.menu .menu-chip');
  const selected = () => chips.evaluateAll(all => all.filter(chip => chip.getAttribute('aria-pressed') === 'true').map(chip => chip.textContent));
  await longPressAt(page, 206, 600);
  assert.deepEqual(await chips.allTextContents(), ['Auto', 'No mode', 'Work', 'Night']);
  assert.deepEqual(await selected(), ['Auto']);
  await chips.nth(3).click();
  await longPressAt(page, 206, 600);
  assert.deepEqual(await selected(), ['Night']);
  await page.screenshot({ path: join(SHOTS, 'focus-auto.png') });
  await chips.first().click();
  await longPressAt(page, 206, 600);
  assert.deepEqual(await selected(), ['Auto']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Tags… on an app, and a dynamic folder of a tag (R71, R70)', async () => {
  const items = [appItem('calc', 0, 0, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await longPress(page, page.locator('.tile[aria-label="Clock"]'));
  await page.locator('.menu').getByText('Tags…', { exact: true }).click();
  await page.locator('.sheet input[aria-label="New tag"]').fill(' Work ');
  await page.keyboard.press('Enter');
  assert.deepEqual((await stored(page)).tags, { 'sample.clock': ['Work'] });
  await page.locator('.sheet input[aria-label="New tag"]').fill('work');
  await page.keyboard.press('Enter');
  assert.deepEqual((await stored(page)).tags, { 'sample.clock': ['Work'] }, 'the same tag in another case went in twice');
  await page.screenshot({ path: join(SHOTS, 'tags-sheet.png') });
  await page.keyboard.press('Escape');
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Add dynamic folder…', { exact: true }).click();
  await page.locator('.sheet').getByText('Tag: Work', { exact: true }).click();
  assert.deepEqual(await slotNames(page, '.folder-wrap[aria-label="Dynamic folder Work"]'), ['Clock']);
  assert.deepEqual(errors, []);
  await context.close();
});

// --- Folder styles and parity of dynamic folders (R85, R28) -----------------------------------------------------

/** The texts of the menu that a long press on `locator` opens. The menu closes after. */
async function menuTexts(page, locator) {
  await longPress(page, locator);
  const texts = await page.locator('.menu button, .menu [role="menuitem"]').allTextContents();
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
  return texts.map(text => text.trim()).filter(text => text !== '');
}

/** The row of a sheet with this label, for its choice buttons. */
const sheetRow = (page, label) => page.locator('.sheet .row', { has: page.locator('.row-label', { hasText: new RegExp(`^${label}$`) }) });

await check('a dynamic folder carries the rules sign, with any style; a folder never does (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 2, 1, NINE.slice(0, 5)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  for (const folderStyle of [{}, { border: false, box: '#ffffff00' }]) {
    const { page, context, errors } = await openPage('grid.html#pane=home', { grid: { ...GRID, folderStyle }, 'pane:home': { items } });
    assert.equal(await page.locator(`${RECENT} .dynamic-mark`).count(), 1, `no sign with ${JSON.stringify(folderStyle)}`);
    assert.equal(await page.locator('.folder-wrap[aria-label="Folder Office"] .dynamic-mark').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

await check('a dynamic folder has every setting of a folder in its menu, and its own rules (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 2, 1, NINE.slice(0, 5)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const folder = await menuTexts(page, page.locator('.folder-wrap[aria-label="Folder Office"] > .label'));
  const dynamic = await menuTexts(page, page.locator(`${RECENT} > .label`));
  // Remove names the tile; every other entry of a folder is in the menu of a dynamic folder.
  const shared = folder.filter(text => !text.startsWith('Remove'));
  assert.deepEqual(shared.filter(text => !dynamic.includes(text)), [], `missing: ${shared} vs ${dynamic}`);
  for (const text of ['Show as its first app', 'Style…', 'Gestures…', 'Resize', 'Last spot opens folder']) {
    assert(dynamic.includes(text), `no ${text}: ${dynamic}`);
  }
  assert(dynamic.includes('Edit rules…') && !folder.includes('Edit rules…'));
  // The open dynamic folder says why it has no order of its own.
  await page.locator(`${RECENT} > .label`).click();
  await page.locator('.overlay-hint').getByText('Its rule sorts these apps', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.overlay').waitFor({ state: 'detached' });
  await page.locator('.folder-wrap[aria-label="Folder Office"] > .label').click();
  await page.locator('.overlay').waitFor();
  assert.equal(await page.locator('.overlay-hint').count(), 0, 'a folder has its own order: no hint');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Show as its first app on a dynamic folder: the box shows the first app of the rule, a tap opens it (R28, R85)', async () => {
  const items = [{ id: 'r', col: 1, row: 2, w: 1, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  await longPress(page, page.locator(RECENT));
  await page.locator('.menu').getByText('Show as its first app', { exact: true }).click();
  const tile = (await stored(page))['pane:home'].items[0].tile;
  assert.equal(tile.cover, true);
  await page.locator(`${RECENT} .folder-box.cover .cover-mark.dynamic`).waitFor();
  assert.equal(await page.locator(RECENT).getAttribute('data-florb-swipe'), 'up', 'a swipe up does not open the folder');
  await page.locator(RECENT).click();
  await page.waitForTimeout(150);
  // The Recent rule sorts by the last use: Camera is the newest in the browser bridge.
  assert(requests.some(args => args[1]?.type === 'launch' && args[1].packageName === 'sample.camera'), `no launch of the first app: ${JSON.stringify(requests.map(args => args[1]?.type))}`);
  await longPress(page, page.locator(RECENT));
  await page.locator('.menu').getByText('Show as a folder', { exact: true }).click();
  assert.equal((await stored(page))['pane:home'].items[0].tile.cover, undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('folder styles: the global style, the dynamic style over it and the style of one folder, outside and inside (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 1, 1, NINE), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Grid settings', { exact: true }).click();
  await page.locator('.sheet').getByText('Folder style…', { exact: true }).click();
  await sheetRow(page, 'Columns').getByText('4', { exact: true }).click();
  await sheetRow(page, 'Preview').getByText('3 × 3', { exact: true }).click();
  assert.deepEqual((await stored(page)).grid.folderStyle, { columns: 4, preview: 3 });
  assert.equal(await page.locator('.folder-wrap[aria-label="Folder Office"] .mini-grid > *').count(), 9, 'the 1 × 1 box shows no 3 × 3 preview');
  await page.mouse.click(206, 40);
  await page.locator('.sheet').waitFor({ state: 'detached' });
  // Inside: the open folder lays out 4 columns.
  await page.locator('.folder-wrap[aria-label="Folder Office"]').click();
  await page.locator('.overlay-slot').first().waitFor();
  const columns = await page.locator('.overlay-slot').evaluateAll(slots => new Set(slots.slice(0, 4).map(slot => Math.round(slot.getBoundingClientRect().top))).size);
  assert.equal(columns, 1, 'the first 4 apps are not on one row');
  await page.keyboard.press('Escape');
  await page.locator('.overlay').waitFor({ state: 'detached' });
  // The dynamic style goes over the global one; Default goes back to it.
  await longPressAt(page, 206, 600);
  await page.locator('.menu').getByText('Grid settings', { exact: true }).click();
  await page.locator('.sheet').getByText('Dynamic folder style…', { exact: true }).click();
  await sheetRow(page, 'Columns').getByText('3', { exact: true }).click();
  assert.deepEqual((await stored(page)).grid.dynamicStyle, { columns: 3 });
  await sheetRow(page, 'Columns').getByText('Like folders', { exact: true }).click();
  assert.deepEqual((await stored(page)).grid.dynamicStyle, {});
  await page.mouse.click(206, 40);
  await page.locator('.sheet').waitFor({ state: 'detached' });
  // One folder: hide its name. The box keeps its place.
  const boxBefore = await page.locator(`${RECENT} > .folder-box`).boundingBox();
  await longPress(page, page.locator(`${RECENT} > .label`));
  await page.locator('.menu').getByText('Style…', { exact: true }).click();
  await sheetRow(page, 'Name').getByText('hidden', { exact: true }).click();
  assert.deepEqual((await stored(page))['pane:home'].items[1].tile.style, { hideName: true });
  assert.equal(await page.locator(`${RECENT} > .label`).count(), 0, 'the name still shows');
  assert.deepEqual(await page.locator(`${RECENT} > .folder-box`).boundingBox(), boxBefore, 'the box moved');
  await page.locator('.sheet').getByText('Use the default style', { exact: true }).click();
  assert.equal((await stored(page))['pane:home'].items[1].tile.style, undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

// --- Drags in big folders with touch (README R6): the open folder, its pages, a large folder tile, the recent apps ---

/** The grid of the phone where folders hold many apps: 5 × 6, big square icons, no dock. */
const BIG_GRID = { columns: 5, rows: 6, iconSize: 70, showLabels: true, iconShape: 'square', dockEnabled: false, lockLayout: false, folderDensity: 1.5 };
const appsNamed = (prefix, count) => Array.from({ length: count }, (_, index) => `sample.${prefix}${String(index + 1).padStart(2, '0')}`);
const BIG_ITEMS = [
  folderItem('media', 3, 2, 2, 2, appsNamed('media', 22)),
  folderItem('location', 3, 0, 2, 1, appsNamed('place', 22)),
  folderItem('finance', 0, 0, 1, 2, appsNamed('money', 14)),
  folderItem('tools', 3, 1, 2, 1, appsNamed('tool', 13)),
  { id: 'recent', col: 4, row: 4, w: 1, h: 2, tile: dynamicTile('Recent') },
  appItem('clock', 3, 5, 'clock'),
];

/** A page with touch input: the drags below use touch events, like the phone. `more`: other stored keys, such as the dock. */
async function openTouchGrid(items = BIG_ITEMS, more = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, hasTouch: true });
  await context.addInitScript(data => {
    if (sessionStorage.getItem('florb.checks') === null) {
      sessionStorage.setItem('florb.checks', '1');
      localStorage.setItem('florb.launcher.data', data);
    }
  }, JSON.stringify({ grid: BIG_GRID, 'pane:home': { items }, ...more }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.locator('.item').first().waitFor();
  const cdp = await context.newCDPSession(page);
  const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === null ? [] : [{ x: at.x, y: at.y, id: 1, radiusX: 4, radiusY: 4 }] });
  /** A finger: a long press on `from`, a drag through `path` with a rest at each point, then it lifts. `shot`: a screenshot before the lift. */
  const drag = async (from, path, { rest = 400, shot } = {}) => {
    await touch('touchStart', from);
    await page.waitForTimeout(500);
    let at = from;
    for (const to of path) {
      for (let step = 1; step <= 10; step++) {
        await touch('touchMove', { x: at.x + ((to.x - at.x) * step) / 10, y: at.y + ((to.y - at.y) * step) / 10 });
        await page.waitForTimeout(16);
      }
      at = to;
      await page.waitForTimeout(to.rest ?? rest);
    }
    if (shot !== undefined) {
      await page.screenshot({ path: join(SHOTS, shot) });
    }
    await touch('touchEnd', null);
    await page.waitForTimeout(400);
  };
  const tap = async at => {
    await touch('touchStart', at);
    await page.waitForTimeout(50);
    await touch('touchEnd', null);
    await page.waitForTimeout(300);
  };
  /** A finger that stays down between steps: `press` is a long press, `to` a move in 10 steps and a rest. */
  const finger = {
    at: null,
    async press(from) {
      await touch('touchStart', from);
      finger.at = from;
      await page.waitForTimeout(500);
    },
    async to(point, rest = 100) {
      const from = finger.at;
      for (let step = 1; step <= 10; step++) {
        await touch('touchMove', { x: from.x + ((point.x - from.x) * step) / 10, y: from.y + ((point.y - from.y) * step) / 10 });
        await page.waitForTimeout(16);
      }
      finger.at = point;
      await page.waitForTimeout(rest);
    },
    async lift() {
      await touch('touchEnd', null);
      await page.waitForTimeout(400);
    },
  };
  return { page, context, errors, drag, tap, finger };
}

const folderTiles = async (page, id) => (await stored(page))['pane:home'].items.find(item => item.id === id)?.tile.tiles.map(entry => entry.id);
const itemIds = async page => (await stored(page))['pane:home'].items.map(item => item.id);

/** Opens a folder of the grid with a tap on its name, and waits for the open folder. */
async function openFolderView(session, name) {
  await session.tap(await centreOf(session.page.locator(`.folder-wrap[aria-label="Folder ${name}"] > .label`)));
  await session.page.locator('.overlay').waitFor();
  await session.page.waitForTimeout(200);
}

await check('touch: reorder an app in a big open folder (R6)', async () => {
  const session = await openTouchGrid();
  const { page, context, errors, drag } = session;
  await openFolderView(session, 'media');
  const slots = page.locator('.overlay-slot');
  await drag(await centreOf(slots.nth(0)), [await centreOf(slots.nth(2))]);
  const tiles = await folderTiles(page, 'media');
  assert.equal(tiles[2], 'media:sample.media01', `the app is at place ${tiles.indexOf('media:sample.media01')}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: after a folder closes on its second page, drags in the next open folder still work (R6)', async () => {
  const session = await openTouchGrid();
  const { page, context, errors, drag, tap } = session;
  // Media to its second page with a swipe, then closed there.
  await openFolderView(session, 'media');
  await page.locator('.overlay-pages').evaluate(element => element.scrollTo({ left: element.clientWidth }));
  await page.waitForTimeout(300);
  await tap({ x: 206, y: 890 });
  await page.locator('.overlay').waitFor({ state: 'detached' });
  // Tools has one page: a reorder in its second row.
  await openFolderView(session, 'tools');
  const slots = page.locator('.overlay-slot');
  await drag(await centreOf(slots.nth(3)), [await centreOf(slots.nth(5))]);
  const tiles = await folderTiles(page, 'tools');
  assert(tiles !== undefined, `tools is gone: ${await itemIds(page)}`);
  assert.equal(tiles[5], 'tools:sample.tool04', `the app is at place ${tiles.indexOf('tools:sample.tool04')}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: move an app to the next page of the open folder at its edge (R6)', async () => {
  const session = await openTouchGrid();
  const { page, context, errors, drag } = session;
  await openFolderView(session, 'media');
  const slots = page.locator('.overlay-slot');
  const pages = await page.locator('.overlay-pages').boundingBox();
  assert(pages !== null);
  const second = await centreOf(slots.nth(1));
  // Rest at the right edge until the next page shows, then drop on its second place.
  await drag(await centreOf(slots.nth(0)), [{ x: pages.x + pages.width - 6, y: second.y, rest: 1200 }, second], { shot: 'folder-next-page.png' });
  const tiles = await folderTiles(page, 'media');
  assert.equal(tiles.indexOf('media:sample.media01'), 13, `the app is at place ${tiles.indexOf('media:sample.media01')}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: drag an app out of a big open folder to a free cell (R6)', async () => {
  const session = await openTouchGrid();
  const { page, context, errors, drag } = session;
  await openFolderView(session, 'media');
  const slots = page.locator('.overlay-slot');
  const clock = await page.locator('.item', { has: page.locator('.tile[aria-label="Clock"]') }).boundingBox();
  assert(clock !== null);
  // Down below the open folder, then to the cell left of Clock (2, 5).
  await drag(await centreOf(slots.nth(0)), [{ x: 206, y: 880, rest: 200 }, { x: clock.x - clock.width / 2, y: clock.y + clock.height / 2 }]);
  assert(!(await folderTiles(page, 'media')).includes('media:sample.media01'), 'the app is still in the folder');
  const moved = (await stored(page))['pane:home'].items.find(item => item.id === 'media:sample.media01');
  assert(moved !== undefined, `no grid tile for the app: ${await itemIds(page)}`);
  assert.deepEqual([moved.col, moved.row], [2, 5]);
  assert.deepEqual(errors, []);
  await context.close();
});

/** The centre of the free cell (1, 3) of BIG_ITEMS: right of Finance's column, half a cell below its bottom. */
async function freeCell(page) {
  const finance = await page.locator('.folder-wrap[aria-label="Folder finance"]').boundingBox();
  assert(finance !== null);
  return { x: finance.x + finance.width * 1.5, y: finance.y + finance.height * 1.75 };
}

await check('touch: reorder an app inside a large folder tile, drag one out to the grid and one onto another folder (R6)', async () => {
  const { page, context, errors, drag } = await openTouchGrid();
  const slots = page.locator('.folder-wrap[aria-label="Folder media"] .folder-slot');
  // 2 × 2 at density 1.5: 3 × 3 slots, the last one the preview of the rest.
  await drag(await centreOf(slots.nth(0)), [await centreOf(slots.nth(2))], { shot: 'folder-tile-reorder.png' });
  assert.deepEqual((await folderTiles(page, 'media')).slice(0, 3), ['media:sample.media02', 'media:sample.media03', 'media:sample.media01']);
  // Through another slot of the tile, so the tiles make room, and on to a free cell.
  await drag(await centreOf(slots.nth(1)), [{ ...(await centreOf(slots.nth(4))), rest: 300 }, await freeCell(page)]);
  const moved = (await stored(page))['pane:home'].items.find(item => item.id === 'media:sample.media03');
  assert(moved !== undefined, `no grid tile for the app: ${await itemIds(page)}`);
  assert.deepEqual([moved.col, moved.row], [1, 3]);
  await drag(await centreOf(slots.nth(0)), [await centreOf(page.locator('.folder-wrap[aria-label="Folder tools"] > .folder-box'))]);
  assert((await folderTiles(page, 'tools')).includes('media:sample.media02'), 'the app did not join tools');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: drag a recent app out of the open recent apps to the grid (R6, R31)', async () => {
  const session = await openTouchGrid();
  const { page, context, errors, drag, tap } = session;
  await tap(await centreOf(page.locator(`${RECENT} > .label`)));
  await page.locator('.overlay').waitFor();
  await page.waitForTimeout(200);
  await drag(await centreOf(page.locator('.overlay-slot').first()), [{ x: 206, y: 880, rest: 200 }, await freeCell(page)]);
  const items = (await stored(page))['pane:home'].items;
  assert.equal(items.length, BIG_ITEMS.length + 1, 'no new tile');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: drag a recent app out of the recent apps tile to the grid (R6, R31)', async () => {
  const { page, context, errors, drag } = await openTouchGrid();
  const slot = page.locator(`${RECENT} .folder-slot`).first();
  const label = await slot.getAttribute('aria-label');
  await drag(await centreOf(slot), [await freeCell(page)]);
  const items = (await stored(page))['pane:home'].items;
  assert.equal(items.length, BIG_ITEMS.length + 1, `no new tile for ${label}`);
  assert.deepEqual(errors, []);
  await context.close();
});

// --- Folders open under a resting drag (README R58) ---------------------------------------------------------------

/** BIG_ITEMS and a small folder in the bottom row, away from where the open folder shows. */
const SPRING_ITEMS = [...BIG_ITEMS, folderItem('low', 0, 5, 1, 1, ['sample.low01', 'sample.low02'])];
const clockOf = page => centreOf(page.locator('.tile[aria-label="Clock"]'));
const boxOf = (page, name) => centreOf(page.locator(`.folder-wrap[aria-label="Folder ${name}"] > .folder-box`));
/** Notes in the page when an open folder shows at any time, so a check sees one that opened and closed again. */
const watchOverlay = page =>
  page.evaluate(() => {
    window.overlaySeen = false;
    new MutationObserver(() => {
      window.overlaySeen ||= document.querySelector('.overlay') !== null;
    }).observe(document.body, { childList: true, subtree: true });
  });
const overlaySeen = page => page.evaluate(() => window.overlaySeen);
const overlayName = page => page.locator('.overlay:not(.leaving) .overlay-title').inputValue();

await check('touch: a drag that rests on a folder opens it, and drops at the slot under the finger (R58)', async () => {
  const { page, context, errors, finger } = await openTouchGrid(SPRING_ITEMS);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'tools'), 300);
  // The cue while it waits: the folder box grows, and no other tile moves.
  const grown = await page.locator('.item.merge-target .folder-wrap > .folder-box').evaluate(element => new DOMMatrix(getComputedStyle(element).transform).a);
  assert(grown > 1.01, `the folder box does not grow: scale ${grown}`);
  assert.equal(await page.locator('.overlay').count(), 0, 'the folder opened before the delay');
  await page.waitForTimeout(500);
  assert.equal(await overlayName(page), 'tools', 'the folder did not open under the finger');
  const slots = page.locator('.overlay-slot');
  await finger.to(await centreOf(slots.nth(1)), 400);
  await page.screenshot({ path: join(SHOTS, 'spring-open-slot.png') });
  assert.equal(await page.locator('.overlay .drop-slot').count(), 1, 'no drop place in the open folder');
  await finger.lift();
  const tiles = await folderTiles(page, 'tools');
  assert.equal(tiles.indexOf('clock'), 1, `the app is at place ${tiles.indexOf('clock')}`);
  assert(!(await itemIds(page)).includes('clock'), 'the app is still on the grid');
  assert(await page.locator('.overlay').isVisible(), 'the folder closed after the drop in it');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: a short pass over a folder opens nothing; a quick drop adds to the end (R6, R58)', async () => {
  const { page, context, errors, finger } = await openTouchGrid(SPRING_ITEMS);
  await watchOverlay(page);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'tools'), 250);
  await finger.to(await freeCell(page), 400);
  await finger.lift();
  assert.equal(await overlaySeen(page), false, 'a short pass opened the folder');
  const moved = (await stored(page))['pane:home'].items.find(item => item.id === 'clock');
  assert.deepEqual([moved?.col, moved?.row], [1, 3]);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'tools'), 250);
  await finger.lift();
  assert.equal(await overlaySeen(page), false, 'a quick drop opened the folder');
  assert.equal((await folderTiles(page, 'tools')).at(-1), 'clock');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: in a folder that opened under the drag, edge paging drops on page 2 (R58)', async () => {
  const { page, context, errors, finger } = await openTouchGrid(SPRING_ITEMS);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'media'), 900);
  assert.equal(await overlayName(page), 'media');
  const slots = page.locator('.overlay-slot');
  const pages = await page.locator('.overlay-pages').boundingBox();
  assert(pages !== null);
  const second = await centreOf(slots.nth(1));
  await finger.to({ x: pages.x + pages.width - 6, y: second.y }, 1200);
  await finger.to(second, 400);
  await finger.lift();
  const tiles = await folderTiles(page, 'media');
  assert.equal(tiles.indexOf('clock'), 13, `the app is at place ${tiles.indexOf('clock')}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: a drag out of a folder that opened under it closes it and drops on the grid (R58)', async () => {
  const { page, context, errors, finger } = await openTouchGrid(SPRING_ITEMS);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'tools'), 900);
  assert.equal(await overlayName(page), 'tools');
  await finger.to(await centreOf(page.locator('.overlay-slot').nth(2)), 200);
  await finger.to({ x: 206, y: 880 }, 200);
  assert.equal(await page.locator('.overlay.leaving').count(), 1, 'the folder did not close when the drag left it');
  await finger.to(await freeCell(page), 400);
  await finger.lift();
  await page.locator('.overlay').waitFor({ state: 'detached' });
  const moved = (await stored(page))['pane:home'].items.find(item => item.id === 'clock');
  assert.deepEqual([moved?.col, moved?.row], [1, 3]);
  assert(!(await folderTiles(page, 'tools')).includes('clock'), 'the app went into the folder');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: a folder that opens away from the finger stays open until the finger comes in (R58)', async () => {
  const { page, context, errors, finger } = await openTouchGrid(SPRING_ITEMS);
  await finger.press(await clockOf(page));
  await finger.to(await boxOf(page, 'low'), 900);
  assert.equal(await overlayName(page), 'low');
  await page.waitForTimeout(400);
  assert.equal(await overlayName(page), 'low', 'the folder closed before the finger came in');
  await finger.to(await centreOf(page.locator('.overlay-slot').nth(0)), 400);
  await finger.lift();
  assert.deepEqual(await folderTiles(page, 'low'), ['clock', 'low:sample.low01', 'low:sample.low02']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: a dock app and an app from another open folder go to a place in a folder that opens (R58)', async () => {
  const dock = [{ id: 'dock-phone', tile: { kind: 'app', packageName: 'sample.phone' } }];
  const { page, context, errors, finger, tap } = await openTouchGrid(SPRING_ITEMS, { grid: { ...BIG_GRID, dockEnabled: true }, dock });
  await finger.press(await centreOf(page.locator('.dock [aria-label="Phone"]')));
  await finger.to(await boxOf(page, 'tools'), 900);
  assert.equal(await overlayName(page), 'tools');
  await finger.to(await centreOf(page.locator('.overlay-slot').nth(0)), 400);
  await finger.lift();
  assert.equal((await folderTiles(page, 'tools'))[0], 'dock-phone');
  assert.deepEqual((await stored(page)).dock, []);
  await tap({ x: 206, y: 890 });
  await page.locator('.overlay').waitFor({ state: 'detached' });
  // Out of the open media folder, then onto tools: tools opens in place of media.
  await tap(await centreOf(page.locator('.folder-wrap[aria-label="Folder media"] > .label')));
  await page.locator('.overlay').waitFor();
  await page.waitForTimeout(200);
  await finger.press(await centreOf(page.locator('.overlay-slot').first()));
  await finger.to({ x: 206, y: 880 }, 200);
  await finger.to(await boxOf(page, 'tools'), 900);
  assert.equal(await overlayName(page), 'tools');
  await finger.to(await centreOf(page.locator('.overlay-slot').nth(1)), 400);
  await finger.lift();
  assert.equal((await folderTiles(page, 'tools'))[1], 'media:sample.media01');
  assert(!(await folderTiles(page, 'media')).includes('media:sample.media01'), 'the app is still in media');
  await tap({ x: 206, y: 890 });
  await page.locator('.overlay').waitFor({ state: 'detached' });
  // A copy of a recent app from the recent apps tile.
  const recent = page.locator(`${RECENT} .folder-slot`).first();
  const label = await recent.getAttribute('aria-label');
  await finger.press(await centreOf(recent));
  await finger.to(await boxOf(page, 'tools'), 900);
  assert.equal(await overlayName(page), 'tools');
  await finger.to(await centreOf(page.locator('.overlay-slot').nth(0)), 400);
  await finger.lift();
  assert.equal(await page.locator('.overlay-slot').first().getAttribute('aria-label'), label, 'the recent app is not at the first place');
  assert.equal((await folderTiles(page, 'tools')).length, 16);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('touch: an app that drops on a dynamic folder goes first in it as a pin; Leave out hides an app (R70)', async () => {
  const { page, context, errors, finger } = await openTouchGrid();
  assert.equal((await slotNames(page, RECENT))[0], 'Camera');
  await finger.press(await clockOf(page));
  await finger.to(await centreOf(page.locator(`${RECENT} > .folder-box`)), 150);
  await finger.lift();
  const recent = (await stored(page))['pane:home'].items.find(item => item.id === 'recent');
  assert.deepEqual(recent.tile.rule.pinned, ['sample.clock']);
  assert(!(await itemIds(page)).includes('clock'), 'the app stayed on the grid');
  await page.locator('.notice', { hasText: 'Pinned Clock in Recent' }).waitFor();
  assert.equal((await slotNames(page, RECENT))[0], 'Clock');
  await longPress(page, page.locator(`${RECENT} .folder-slot[aria-label="Camera"]`));
  await page.locator('.menu').getByText('Leave out of this folder', { exact: true }).click();
  assert.deepEqual((await stored(page))['pane:home'].items.find(item => item.id === 'recent').tile.rule.exclude, ['sample.camera']);
  assert.deepEqual((await slotNames(page, RECENT)).slice(0, 2), ['Clock', 'Chrome'], 'the app still shows');
  assert.deepEqual(errors, []);
  await context.close();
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

/**
 * The search pane with this stored data and these recent results. The phone's private images answer with `DOT_PNG`.
 * `viewport`: the pane's size, for example a portal (R68). `hasTouch`: touch input, like the phone.
 */
async function openSearch(data, recents, { viewport = { width: 412, height: 915 }, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: 'dark', hasTouch });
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
    // The first line: chips under it have their own menu.
    await longPress(page, row.first().locator('.search-line'));
    await page.locator('.menu').getByText('Add to Home', { exact: true }).click({ timeout: 3000 }).catch(problem => {
      throw new Error(`${query}: ${problem.message}`);
    });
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

const rowOf = (page, title) => page.locator('.search-row', { has: page.locator('.search-title', { hasText: new RegExp(`^${title.replace(/[.+*?()[\]\\]/g, '\\$&')}$`) }) }).first();
const subtitles = page => page.locator('.search-row .search-subtitle').allTextContents();
const tap = async locator => {
  await locator.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, buttons: 1 });
  await locator.dispatchEvent('pointerup', { pointerId: 1, isPrimary: true, button: 0, buttons: 0 });
};

const chipLabels = row => row.locator('.search-chip').evaluateAll(chips => chips.map(chip => chip.getAttribute('aria-label')));

/** A horizontal or vertical drag on a row with the mouse: pointer events like a finger. */
async function dragRow(page, locator, dx, dy) {
  const box = await locator.locator('.search-line').boundingBox();
  assert(box !== null, 'no row to drag');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(x + (dx * step) / 8, y + (dy * step) / 8);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(80);
}

await check('a contact is one row: the whole name on the first line, chips with labels under it that wrap; late rows move no row (R53, R65)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  await page.locator('input.search').fill('dan');
  await rowOf(page, 'Dana Levi').waitFor();
  const webTop = await rowOf(page, 'dan').evaluate(row => row.getBoundingClientRect().top);
  await page.locator('input.search').fill('dana');
  // The local rows show in the frame of the key press: the web row keeps its place while the phone answers.
  assert.equal(await rowOf(page, 'dana').evaluate(row => row.getBoundingClientRect().top), webTop, 'the web row moved');
  const dana = rowOf(page, 'Dana Levi');
  await dana.waitFor();
  await page.waitForTimeout(50);
  const titles = await rowTitles(page);
  assert.equal(titles.filter(title => title === 'Dana Levi').length, 1, 'the person shows twice');
  const labels = await chipLabels(dana);
  for (const label of ['Mobile · Default', 'WhatsApp', 'Work', 'Home · Default', 'kindle', 'Messages', 'Phone', 'Gmail']) {
    assert(labels.includes(label), `no chip ${label}: ${labels}`);
  }
  assert.equal(new Set(labels).size, labels.length, `two chips with one label: ${labels}`);
  // No chip cuts the name, and the chips wrap to more lines.
  const title = await dana.locator('.search-title').evaluate(element => ({ cut: element.scrollWidth > element.clientWidth, width: element.getBoundingClientRect().width }));
  assert(!title.cut && title.width > 250, `the name is cut: ${JSON.stringify(title)}`);
  const lines = await dana.locator('.search-chip').evaluateAll(chips => new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size);
  assert(lines >= 2, `the chips do not wrap: ${lines} line`);
  const height = await dana.evaluate(row => row.getBoundingClientRect().height);
  await page.waitForTimeout(300);
  assert.equal(await dana.evaluate(row => row.getBoundingClientRect().height), height, 'the row grew after it came');
  await page.screenshot({ path: join(SHOTS, 'search-contact.png') });
  await tap(dana.locator('.search-chip[aria-label="WhatsApp"]'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('openContact') && text.includes('action: open')), `no WhatsApp: ${requests}`);
  // The recent result keeps the detail: the contact's name, the action, the label and the value.
  await page.waitForFunction(() => document.querySelector('input.search')?.value === '');
  assert.deepEqual((await subtitles(page))[0], 'Open · WhatsApp · Message +972 54-123-4567');
  assert.equal(await page.locator('.search-row').first().locator('.detail-badge').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a narrow search (a mini card) keeps the whole name and wraps the chips (R65)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await page.setViewportSize({ width: 260, height: 700 });
  await page.locator('input.search').fill('dana');
  const dana = rowOf(page, 'Dana Levi');
  await dana.locator('.search-chip').first().waitFor();
  const title = await dana.locator('.search-title').evaluate(element => element.scrollWidth <= element.clientWidth);
  assert(title, 'the name is cut at 260 px');
  const overflow = await dana.locator('.search-chip').evaluateAll(chips => chips.some(chip => chip.getBoundingClientRect().right > innerWidth));
  assert(!overflow, 'a chip leaves the screen');
  await page.screenshot({ path: join(SHOTS, 'search-contact-narrow.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('typed numbers, emails, links, places and settings pages act at once; person shortcuts without a contact are one row (R54)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  const first = async query => {
    await page.locator('input.search').fill(query);
    await page.locator('.search-row.top').waitFor();
    return [(await rowTitles(page))[0], (await subtitles(page))[0]];
  };
  assert.deepEqual(await first('+972541234567'), ['+972541234567', 'Call']);
  assert.deepEqual(await chipLabels(page.locator('.search-row.top')), ['Message', 'WhatsApp']);
  await page.screenshot({ path: join(SHOTS, 'search-number.png') });
  await tap(page.locator('.search-row.top .search-chip[aria-label="WhatsApp"]'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('quickAction') && text.includes('whatsapp')), `no WhatsApp: ${requests}`);
  assert.deepEqual(await first('dana@example.com'), ['dana@example.com', 'Email']);
  assert.deepEqual(await first('florb.app'), ['florb.app', 'Open in the browser']);
  assert.deepEqual(await first('navigate to Herzl 12'), ['Herzl 12', 'Directions']);
  await page.locator('input.search').fill('wifi');
  await tap(rowOf(page, 'Wi-Fi'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('openSystemSettings') && text.includes('wifi')), `no settings: ${requests}`);
  await page.locator('input.search').fill('dentist');
  await rowOf(page, 'Dentist').waitFor();
  assert((await rowOf(page, 'Dentist').locator('.search-subtitle').textContent()).startsWith('Tomorrow'), 'the event has no day');
  assert.deepEqual(await chipLabels(rowOf(page, 'Dentist')), ['Navigate']);
  await page.locator('input.search').fill('yoni');
  await rowOf(page, 'Yoni Bar').waitFor();
  assert.deepEqual(await rowOf(page, 'Yoni Bar').locator('.search-subtitle').textContent(), 'Messages');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Add to Home of a contact detail chip stores its kind, label and place, never the number; the tile does that action (R55)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID, 'pane:home': { items: [] } }, []);
  await page.locator('input.search').fill('dana');
  const chip = rowOf(page, 'Dana Levi').locator('.search-chip[aria-label="Mobile · Default"]');
  await chip.waitFor();
  await longPress(page, chip);
  await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  const [item] = (await stored(page))['pane:home'].items;
  assert.deepEqual(item.tile, { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi · Mobile', detail: { kind: 'phone', label: 'Mobile', index: 0, action: 'call' } });
  await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  assert.equal(await page.locator('.tile[aria-label="Dana Levi · Mobile"] .detail-badge').count(), 1, 'the tile has no action sign');
  await page.screenshot({ path: join(SHOTS, 'home-detail-tile.png') });
  await page.locator('.tile[aria-label="Dana Levi · Mobile"]').click();
  await page.waitForTimeout(100);
  assert(requests.some(text => text.includes('openContact') && text.includes('action: call')), `no call: ${requests}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Search settings turn a source off: with contacts off the person is one row of app shortcuts (R54)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await tap(page.locator('.search-settings-link'));
  await page.locator('.sheet h2', { hasText: 'Search settings' }).waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, 'search-settings.png') });
  await tap(page.locator('.sheet .row', { hasText: 'Contacts and their details' }));
  assert.deepEqual((await stored(page)).searchSettings, { off: ['contacts'] });
  await page.mouse.click(200, 40);
  await page.locator('input.search').fill('dana');
  await rowOf(page, 'Dana Levi').waitFor();
  assert.deepEqual(await chipLabels(rowOf(page, 'Dana Levi')), ['Messages', 'Phone', 'Gmail']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a swipe right or left on a row runs its action; a vertical move does not; settings change the action of a type (R66)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  const asked = text => requests.filter(request => request.includes(text)).length;
  await page.locator('input.search').fill('+972541234567');
  const number = page.locator('.search-row.top');
  await number.waitFor();
  assert.equal(await number.getAttribute('data-florb-swipe'), 'right left');
  // A short move slides back and does nothing.
  await dragRow(page, number, 40, 0);
  assert.equal(asked('quickAction'), 0, 'a short swipe ran');
  // A vertical move is the list's: no swipe, no tap.
  await dragRow(page, number, 4, 160);
  assert.equal(asked('quickAction'), 0, 'a vertical move ran an action');
  // Right: Call (the default of a typed number).
  await dragRow(page, number, 220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('call')).length, 1, `no call: ${requests}`);
  // Left: Message.
  await page.locator('input.search').fill('+972541234567');
  await dragRow(page, page.locator('.search-row.top'), -220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('message')).length, 1, `no message: ${requests}`);
  // Search settings: a right swipe on a typed number opens WhatsApp.
  await page.locator('input.search').fill('');
  await tap(page.locator('.search-settings-link'));
  const numbers = page.locator('.swipe-type', { hasText: 'Typed numbers' });
  await numbers.waitFor();
  await tap(numbers.locator('.row', { hasText: 'Swipe right' }).getByRole('radio', { name: 'WhatsApp' }));
  assert.deepEqual((await stored(page)).searchSettings.swipes, { number: { right: 'whatsapp', left: 'message' } });
  await page.mouse.click(200, 40);
  await page.locator('input.search').fill('+972541234567');
  await dragRow(page, page.locator('.search-row.top'), 220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('whatsapp')).length, 1, `no WhatsApp: ${requests}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a vertical touch drag that starts on a row with side swipes scrolls the results, at full size and in a portal (R66, R68)', async () => {
  // A portal of 4 × 2 cells is about this size on a phone.
  for (const viewport of [{ width: 412, height: 915 }, { width: 380, height: 190 }]) {
    const { page, context, errors } = await openSearch({ grid: GRID }, [], { viewport, hasTouch: true });
    await page.locator('input.search').fill('a');
    const row = page.locator('.search-row[data-florb-swipe~="left"]').first();
    await row.waitFor();
    await page.locator('input.search').blur();
    const box = await row.boundingBox();
    assert(box !== null, 'no row with side swipes');
    const cdp = await context.newCDPSession(page);
    // Single touch events: Chromium's own Input.synthesizeScrollGesture scrolls nothing on Linux (the CI runner).
    const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    for (let step = 1; step <= 10; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: finger.x, y: finger.y - step * 10 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(200);
    const scrolled = await page.locator('.search-results').evaluate(element => element.scrollTop);
    assert(scrolled > 50, `the results scrolled ${scrolled} px at ${viewport.width} × ${viewport.height}`);
    assert.equal(await page.locator('.search-row.swiping').count(), 0, 'a row swiped');
    assert.deepEqual(errors, []);
    await context.close();
  }
});

await check('long press on a chip: never show WhatsApp here; the settings list it with the apps that never message (R64)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await page.locator('input.search').fill('dana');
  const dana = rowOf(page, 'Dana Levi');
  const whatsapp = dana.locator('.search-chip[aria-label="WhatsApp"]');
  await whatsapp.waitFor();
  await longPress(page, whatsapp);
  await page.locator('.menu').getByText('Never show WhatsApp here', { exact: true }).click();
  assert.deepEqual((await stored(page)).searchSettings.handlers, { defaults: {}, blocked: { message: ['com.whatsapp'] }, hidden: [] });
  await page.waitForTimeout(50);
  assert(!(await chipLabels(dana)).includes('WhatsApp'), 'the WhatsApp chip still shows');
  // A long press on an app row hides the app from search.
  await page.locator('input.search').fill('camera');
  await longPress(page, rowOf(page, 'Camera').locator('.search-line'));
  await page.locator('.menu').getByText('Never show Camera in search', { exact: true }).click();
  await page.waitForTimeout(50);
  assert.equal(await rowOf(page, 'Camera').count(), 0, 'a hidden app shows');
  await page.locator('input.search').fill('');
  await tap(page.locator('.search-settings-link'));
  const messages = page.locator('.handler-kind', { hasText: 'Message' });
  await messages.waitFor();
  assert.equal(await messages.locator('.search-chip', { hasText: 'WhatsApp' }).count(), 1, 'the settings do not list WhatsApp');
  // The default app for email: a pick from the apps that send email.
  await tap(page.locator('.row[aria-label="App for Email"]'));
  await page.locator('.picker-app', { hasText: 'Gmail' }).waitFor();
  assert.equal(await page.locator('.picker-app').count(), 1, 'the picker shows apps that do not send email');
  await tap(page.locator('.picker-app', { hasText: 'Gmail' }));
  assert.deepEqual((await stored(page)).searchSettings.handlers.defaults, { email: 'sample.gmail' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'search-settings-handlers.png') });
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
// --- The sheet page (README R60, R61) with a fake native bridge ---------------------------------------------------

/** A launcher state for the sheet: Home, a site at 1, 0, an off-map pane, and a grid with a folder and an app. */
const SHEET_DATA = {
  grid: GRID,
  'pane:home': { items: [appItem('cam', 0, 0, 'camera'), folderItem('Work', 1, 0, 1, 1, ['sample.maps', 'sample.drive'])] },
};
const SHEET_STATE = {
  protocol: 1,
  paneId: 'florb-sheet',
  panes: [
    { id: 'home', label: 'Home', sameOrigin: true, kind: 'grid', x: 0, y: 0 },
    { id: 'digest', label: 'Digest', sameOrigin: false, kind: 'site', x: 1, y: 0 },
  ],
  offMap: [{ id: 'cal', label: 'Calendar', sameOrigin: false, kind: 'appWidgets' }],
  apps: [{ packageName: 'sample.camera', label: 'Camera', icon: 'data:image/png;base64,iVBORw0KGgo=', ownIcon: 'data:image/png;base64,iVBORw0KGgo=', hidden: false }],
  data: { ...SHEET_DATA, focus: { modes: [{ id: 'deep-work', name: 'Deep work', panes: {}, grids: {}, hideApps: [] }] } },
  insets: { top: 24, bottom: 24, left: 0, right: 0, ime: 0, dots: 0 },
  visible: true,
  theme: { lightWallpaper: false, palette: null },
  recents: { access: false, apps: [], usage: {} },
  notifications: { access: false, counts: {} },
  access: { contacts: false, calendar: false }, focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
};

/** The sheet in a phone-sized window. `window.florb` answers every request with null and keeps it in `__sent`. */
async function openSheet(hash, change = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 });
  await context.addInitScript(state => {
    window.__florbInit = state;
    window.__sent = [];
    window.florb = {
      onmessage: null,
      postMessage(text) {
        const message = JSON.parse(text);
        window.__sent.push(message);
        setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'reply', id: message.id, ok: true, value: message.type === 'hello' ? state : null }) }), 0);
      },
    };
    window.__emit = event => window.florb.onmessage?.({ data: JSON.stringify(event) });
  }, { ...SHEET_STATE, ...change });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/sheet.html#${hash}`);
  await page.locator('.fsheet-body').waitFor();
  return { page, context, errors };
}

const sent = (page, type) => page.evaluate(kind => window.__sent.filter(message => message.type === kind), type);
const emit = (page, event) => page.evaluate(value => window.__emit(value), event);
const preview = (url, change = {}) => ({ type: 'sitePreview', preview: { url, finalUrl: url, hosts: [new URL(url).host], title: null, name: null, themeColor: null, icon: null, error: null, done: false, existing: [], ...change } });

/** The boxes that must not move while the preview comes in. */
const sheetBoxes = page => page.evaluate(() => ['.fsheet-preview', '.fsheet-frame', '.fsheet-name', '.fsheet-status', '.fsheet-tabs', '.fsheet-primary.wide'].map(selector => JSON.stringify(document.querySelector(selector)?.getBoundingClientRect())));

await check('add sheet: the preview fills in with no layout shift; name, icon, colour, redirect and sign-in setup (R61)', async () => {
  const url = 'https://shop.example.com/start';
  const { page, context, errors } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`);
  // The icon loads from here, so the check does not depend on how fast the runner fails to reach that host (the sheet drops an icon that fails).
  await context.route('https://app.shopcloud.io/icon-192.png', route => route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG }));
  assert.deepEqual((await sent(page, 'previewSite')).map(message => message.url), [url]);
  await page.waitForTimeout(260);
  const frame = (await sent(page, 'previewFrame')).at(-1);
  assert(frame !== undefined && Math.round(frame.bounds.width) === 104 && Math.round(frame.bounds.height) === 196, `frame ${JSON.stringify(frame)}`);
  const before = await sheetBoxes(page);
  assert.equal(await page.locator('.fsheet-name').inputValue(), 'Example');
  await page.screenshot({ path: join(SHOTS, 'add-sheet-loading.png') });
  await emit(page, preview(url, { hosts: ['shop.example.com', 'login.microsoftonline.com', 'app.shopcloud.io'], finalUrl: 'https://app.shopcloud.io/home', title: 'Shop · Home', themeColor: '#2255aa' }));
  await emit(page, preview(url, { hosts: ['shop.example.com', 'login.microsoftonline.com', 'app.shopcloud.io'], finalUrl: 'https://app.shopcloud.io/home', title: 'Shop · Home', name: 'Shop', themeColor: '#2255aa', icon: 'https://app.shopcloud.io/icon-192.png', done: true }));
  await page.waitForTimeout(50);
  assert.deepEqual(await sheetBoxes(page), before, 'a box moved when the preview came');
  assert.equal(await page.locator('.fsheet-name').inputValue(), 'Shop');
  assert.equal(await page.locator('.fsheet-site-head img').getAttribute('src'), 'https://app.shopcloud.io/icon-192.png');
  assert.match(await page.locator('.fsheet-status').innerText(), /example\.com sends you to app\.shopcloud\.io/);
  await page.screenshot({ path: join(SHOTS, 'add-sheet-ready.png') });
  // The free cells are next to a pane; the default is left of Home's row.
  assert.deepEqual(await page.locator('.fsheet-cell.free').evaluateAll(cells => cells.map(cell => cell.getAttribute('aria-label')).sort()), ['Cell -1, 0', 'Cell 0, -1', 'Cell 0, 1', 'Cell 1, -1', 'Cell 1, 1', 'Cell 2, 0'].sort());
  await page.locator('.fsheet-cell.free[aria-label="Cell 0, 1"]').click();
  await page.locator('.fsheet-name').fill('My shop');
  await page.locator('.fsheet-primary.wide').click();
  const [request] = await sent(page, 'addSite');
  assert.equal(request.label, 'My shop');
  assert.deepEqual(request.pane.at, { x: 0, y: 1 });
  assert.equal(request.pane.url, 'https://app.shopcloud.io/home');
  for (const host of ['shop.example.com', '*.example.com', 'app.shopcloud.io', '*.shopcloud.io']) assert(request.pane.appHosts.includes(host), host);
  assert(request.pane.signInHosts.includes('login.microsoftonline.com'));
  assert.deepEqual(request.open, { kind: 'pane' });
  assert.deepEqual(request.writes, {});
  assert.deepEqual(errors, []);
  await context.close();
});

await check('add sheet: off the map with a gesture, a link tile in a folder, a mini pane tile, and "Go there" for a site that is a pane (R61)', async () => {
  const url = 'https://digest.example.org/';
  const { page, context, errors } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`);
  await page.getByRole('tab', { name: 'Off the map' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Tall' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Double-tap' }).click();
  await page.locator('.fsheet-primary.wide').click();
  let [request] = await sent(page, 'addSite');
  assert.equal(request.pane.at, null);
  assert.deepEqual(request.open, { kind: 'mini', size: 'tall' });
  assert.deepEqual(request.writes.gestures.doubleTap, { kind: 'miniPane', paneId: request.pane.id, width: 360, height: 600 });
  assert.equal(request.writes.gestures.swipeUp.kind, 'search', 'the other gestures stay');
  await page.screenshot({ path: join(SHOTS, 'add-sheet-off-map.png') });

  await page.evaluate(() => (window.__sent = []));
  await emit(page, preview(url, { icon: 'https://digest.example.org/apple-touch-icon.png', done: true }));
  await page.getByRole('tab', { name: 'Link tile' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Work' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'In Florb as a mini pane' }).click();
  await page.locator('.fsheet-primary.wide').click();
  assert.match(await page.locator('.fsheet-problem').innerText(), /in a folder opens in the browser/);
  assert.deepEqual(await sent(page, 'addSite'), []);
  await page.locator('.fsheet-chips button', { hasText: 'In the browser' }).click();
  await page.locator('.fsheet-primary.wide').click();
  [request] = await sent(page, 'addSite');
  assert.equal(request.pane, null);
  const folder = request.writes['pane:home'].items.find(item => item.id === 'Work');
  assert.deepEqual(folder.tile.tiles.at(-1).tile, { kind: 'link', url, label: 'Example', icon: 'https://digest.example.org/apple-touch-icon.png' });

  await page.evaluate(() => (window.__sent = []));
  await page.locator('.fsheet-chips button', { hasText: 'On the grid' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'In Florb as a mini pane' }).click();
  await page.locator('.fsheet-primary.wide').click();
  [request] = await sent(page, 'addSite');
  const tile = request.writes['pane:home'].items.at(-1);
  assert.equal(tile.tile.kind, 'link');
  // The size picked for the off-map pane above stays picked.
  assert.deepEqual(tile.gestures.tap, { kind: 'miniPane', paneId: request.pane.id, width: 360, height: 600 });
  assert.equal(request.pane.at, null);

  await emit(page, preview(url, { existing: [{ id: 'digest', label: 'Digest', onMap: true }], done: true }));
  await page.locator('.fsheet-status button', { hasText: 'Go there' }).click();
  assert.deepEqual((await sent(page, 'runFlorbAction')).map(message => message.uri), ['florb://action/pane?pane=digest']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('add sheet in a focus mode: each write keeps the tiles that the mode hides, swaps and shows in the dock (R61, R81)', async () => {
  const url = 'https://digest.example.org/';
  const mode = { id: 'deep-work', name: 'Deep work', panes: {}, hideApps: [], dock: [], grids: { 'pane:home': {}, home: { hide: ['Work'], swap: { cam: { kind: 'app', packageName: 'sample.swapped' } } } } };
  delete mode.grids['pane:home'];
  const stored = SHEET_DATA['pane:home'].items;
  const { page, context, errors } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`, {
    data: { ...SHEET_DATA, focus: { modes: [mode] } },
    focus: { mode: 'deep-work', allowAppsUntil: null, byHand: true, missing: [] },
  });
  for (const [tab, added] of [['Link tile', 1], ['Portal', 1]]) {
    await page.evaluate(() => (window.__sent = []));
    await page.getByRole('tab', { name: tab }).click();
    await page.locator('.fsheet-primary.wide').click();
    const [request] = await sent(page, 'addSite');
    const { items } = request.writes['pane:home'];
    assert.deepEqual(items.slice(0, -added).map(item => [item.id, item.tile.packageName ?? item.tile.name]), stored.map(item => [item.id, item.tile.packageName ?? item.tile.name]), tab);
    assert.equal(items.length, stored.length + added, tab);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

await check('add sheet without an address: the clipboard fills the field, Preview loads it (R61)', async () => {
  const { page, context, errors } = await openSheet('mode=add');
  assert.equal(await page.locator('.fsheet-primary').isDisabled(), true);
  await emit(page, { type: 'clipboardUrl', url: 'https://news.example.com/a' });
  assert.equal(await page.locator('.fsheet-input').inputValue(), 'https://news.example.com/a');
  await page.locator('.fsheet-input').fill('example.com');
  await page.locator('.fsheet-primary').click();
  await page.locator('.fsheet-preview').waitFor();
  await page.waitForTimeout(50);
  assert.deepEqual((await sent(page, 'previewSite')).map(message => message.url), ['https://example.com']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Florb actions list: every action, Copy and Test send its link; a mini pane asks for a pane and a size (R60)', async () => {
  const { page, context, errors } = await openSheet('mode=actions');
  assert.equal(await page.locator('.fsheet-action').count(), 19);
  await page.locator('.fsheet-action[data-kind="search"] .fsheet-action-head').click();
  await page.locator('.fsheet-action[data-kind="search"] button', { hasText: 'Copy' }).click();
  assert.deepEqual((await sent(page, 'copyText')).map(message => message.text), ['florb://action/search']);
  await page.locator('.notice', { hasText: 'Copied' }).waitFor();
  await page.locator('.fsheet-action[data-kind="miniPane"] .fsheet-action-head').click();
  const row = page.locator('.fsheet-action[data-kind="miniPane"]');
  assert.equal(await row.locator('button', { hasText: 'Test' }).isDisabled(), true);
  await row.locator('.fsheet-chips button', { hasText: 'Calendar' }).click();
  await row.locator('.fsheet-chips button', { hasText: 'Small' }).click();
  assert.equal(await row.locator('.fsheet-action-uri').innerText(), 'florb://action/miniPane?pane=cal&size=small');
  await row.locator('button', { hasText: 'Test' }).click();
  assert.deepEqual((await sent(page, 'runFlorbAction')).map(message => message.uri), ['florb://action/miniPane?pane=cal&size=small']);
  // A focus action picks a mode of the layout (README R81).
  await page.locator('.fsheet-action[data-kind="focus"] .fsheet-action-head').click();
  const focusRow = page.locator('.fsheet-action[data-kind="focus"]');
  await focusRow.locator('.fsheet-chips button', { hasText: 'Deep work' }).click();
  assert.equal(await focusRow.locator('.fsheet-action-uri').innerText(), 'florb://action/focus?mode=deep-work');
  await page.screenshot({ path: join(SHOTS, 'florb-actions.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('create shortcut picker: a folder action makes a shortcut named after the folder (R60)', async () => {
  const { page, context, errors } = await openSheet('mode=shortcut');
  const row = page.locator('.fsheet-action[data-kind="folder"]');
  await row.locator('.fsheet-action-head').click();
  await row.locator('.fsheet-chips button', { hasText: 'Home' }).click();
  await row.locator('.fsheet-chips button', { hasText: 'Work' }).click();
  await row.locator('button', { hasText: 'Make shortcut' }).click();
  assert.deepEqual(await sent(page, 'shortcutDone'), [{ type: 'shortcutDone', uri: 'florb://action/folder?pane=home&item=Work', label: 'Work', id: (await sent(page, 'shortcutDone'))[0].id }]);
  await page.screenshot({ path: join(SHOTS, 'shortcut-picker.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('half a bridge: the page reloads at most 3 times, then names the missing part', async () => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  // Only `window.florb`, as the gap of LauncherBridge.kt (`ReplacedScript`) gave it.
  await context.addInitScript(() => {
    window.florb = { postMessage() {}, onmessage: null };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let loads = 0;
  page.on('request', request => {
    if (request.url().includes('grid.html')) loads++;
  });
  await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`);
  await page.waitForFunction(() => sessionStorage.getItem('florb.halfBridgeReloads') === '3');
  await page.waitForTimeout(300);
  assert.equal(loads, 4, `loads: ${loads}`);
  assert(errors.at(-1)?.includes('no window.__florbInit'), errors.join(' | '));
  await context.close();
});

await check('a shortcut tile without the Home role: each tap asks once, one notice with the Home app button (R63)', async () => {
  const tile = { kind: 'shortcut', packageName: 'sample.contacts', shortcutId: '3589i7f.3789r1260', label: 'Ayelet Amir' };
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [{ id: 's1', col: 0, row: 0, w: 1, h: 1, tile }] } });
  const asked = [];
  page.on('console', message => message.text().includes('startShortcut') && asked.push(message.text()));
  const item = page.locator('.item').first();
  for (let tap = 0; tap < 3; tap++) {
    await item.click();
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(100);
  assert.equal(asked.length, 3, `startShortcut requests: ${asked.length}`);
  const notices = page.locator('.notice');
  assert.equal(await notices.count(), 1, `notices: ${await notices.allTextContents()}`);
  assert.match(await notices.first().textContent(), /not your default Home app.*The app opened instead/);
  assert.equal(await notices.first().getByText('Home app', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('app icons: a missing file loads again once, a broken one falls back to the own icon, then a letter; a slow one gets a tile; a new app list tries again; an app not in the list is an empty dashed box (R86)', async () => {
  const origin = `http://127.0.0.1:${address.port}`;
  const app = (name, icon, ownIcon) => ({ packageName: `sample.${name.toLowerCase()}`, label: name, icon: `${origin}${icon}`, ownIcon: `${origin}${ownIcon}`, hidden: false });
  const apps = [
    app('Again', '/icons/pack/again.png', '/icons/app/own.png'),
    app('Missing', '/icons/pack/missing.png', '/icons/app/own.png'),
    app('Broken', '/icons/pack/broken.png', '/icons/app/empty.png'),
    app('Slow', '/icons/pack/slow.png', '/icons/app/own.png'),
  ];
  // A tile of an app that the list does not have: a disabled app, or one that is gone (README R86).
  const items = [...apps, { packageName: 'sample.gone' }].map((entry, index) => ({ id: `a${index}`, col: index, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: entry.packageName } }));
  const state = {
    protocol: 1,
    paneId: 'home',
    panes: [{ id: 'home', x: 0, y: 0, sameOrigin: true, kind: 'grid' }],
    offMap: [],
    apps,
    data: { grid: GRID, 'pane:home': { items } },
    insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
    visible: true,
    theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
    recents: { access: false, apps: [], usage: {} },
    notifications: { access: false, counts: {} },
    access: { contacts: false, calendar: false }, focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
  };
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  context.setDefaultTimeout(5000);
  const reads = {};
  let openSlow = () => undefined;
  const slowGate = new Promise(resolve => (openSlow = resolve));
  await context.route(`${origin}/icons/**`, async route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').pop();
    reads[name] = [...(reads[name] ?? []), url.search];
    if ((name === 'again.png' && url.search === '') || name === 'missing.png') {
      return route.fulfill({ status: 404, body: '' });
    }
    if (name === 'broken.png') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: 'not a png' });
    }
    if (name === 'empty.png') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: '' });
    }
    if (name === 'slow.png') {
      await slowGate;
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG });
  });
  // Florb's side of the bridge: the first state, and a port that answers hello with the state, other requests with null.
  await context.addInitScript(first => {
    window.__florbInit = first;
    const port = {
      onmessage: null,
      postMessage(text) {
        const { id, type } = JSON.parse(text);
        const value = type === 'hello' ? first : null;
        setTimeout(() => port.onmessage?.({ data: JSON.stringify({ type: 'reply', id, ok: true, value }) }), 0);
      },
    };
    window.florb = port;
    window.__send = event => port.onmessage?.({ data: JSON.stringify(event) });
  }, state);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`${origin}/launcher/grid.html#pane=home`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelectorAll('.item').length === 5).catch(problem => {
      throw new Error(`${problem.message}; page errors: ${errors.join('; ')}`);
    });
    const shown = label =>
      page.locator(`[aria-label="${label}"]`).first().evaluate(element => {
        const image = element.querySelector('img.icon');
        const letter = element.querySelector('.icon-letter');
        return image === null
          ? { letter: letter?.textContent ?? null }
          : { src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, pending: image.classList.contains('pending'), background: getComputedStyle(image).backgroundColor };
      });
    // A slow file: nothing for the first 400 ms (no flash), then a tile.
    assert.equal((await shown('Slow')).background, 'rgba(0, 0, 0, 0)');
    await page.waitForTimeout(700);
    assert.notEqual((await shown('Slow')).background, 'rgba(0, 0, 0, 0)', 'a slow icon shows nothing');
    openSlow();
    await page.waitForFunction(() => [...document.querySelectorAll('img.icon')].every(image => image.complete));
    await page.waitForTimeout(100);
    const again = await shown('Again');
    assert(again.src.endsWith('/icons/pack/again.png?retry=1') && again.loaded, `again: ${JSON.stringify(again)}`);
    const missing = await shown('Missing');
    assert(missing.src.endsWith('/icons/app/own.png') && missing.loaded, `missing: ${JSON.stringify(missing)}`);
    assert.deepEqual(reads['missing.png'], ['', '?retry=1']);
    assert.deepEqual(await shown('Broken'), { letter: 'B' });
    const gone = await page.locator('[aria-label="sample.gone"]').first().evaluate(element => {
      const box = element.querySelector('.icon-missing');
      return box === null ? null : { text: box.textContent, border: getComputedStyle(box).borderStyle };
    });
    assert.deepEqual(gone, { text: '', border: 'dashed' });
    assert(!(await page.locator('.icon-letter').allTextContents()).includes('?'), 'a tile shows "?"');
    const slow = await shown('Slow');
    assert(slow.loaded && !slow.pending && slow.background === 'rgba(0, 0, 0, 0)', `slow: ${JSON.stringify(slow)}`);
    // The phone sends the list again (for example after it wrote the files): the failed files load again.
    const before = reads['broken.png'].length;
    await page.evaluate(list => window.__send({ type: 'apps', apps: list }), apps);
    await page.waitForTimeout(300);
    assert(reads['broken.png'].length > before, 'a new app list did not read the failed file again');
    assert.deepEqual(errors, []);
  } finally {
    openSlow();
    await context.close();
  }
});

await check('the answer to hello wins over the start state, also when it comes before the page subscribed (R86)', async () => {
  // The phone changed the layout while the page loaded (a tile of an uninstalled app left): the start script has the
  // old layout, the answer to hello the new one.
  const tile = name => ({ id: name, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: `sample.${name}` } });
  const apps = ['old', 'new'].map(name => ({ packageName: `sample.${name}`, label: name === 'old' ? 'Old' : 'New', icon: '', ownIcon: '', hidden: false }));
  const base = {
    protocol: 1,
    paneId: 'home',
    panes: [{ id: 'home', x: 0, y: 0, sameOrigin: true, kind: 'grid' }],
    offMap: [],
    apps,
    insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
    visible: false,
    theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
    recents: { access: false, apps: [], usage: {} },
    notifications: { access: false, counts: {} },
    access: { contacts: false, calendar: false },
    focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
  };
  const first = { ...base, data: { grid: GRID, 'pane:home': { items: [tile('old')] } } };
  const answer = { ...base, data: { grid: GRID, 'pane:home': { items: [tile('new')] } } };
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  context.setDefaultTimeout(5000);
  await context.addInitScript(([start, hello]) => {
    window.__florbInit = start;
    const port = {
      onmessage: null,
      postMessage(text) {
        const { id, type } = JSON.parse(text);
        // At once, before the next frame: before the effects of the first render run.
        queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ type: 'reply', id, ok: true, value: type === 'hello' ? hello : null }) }));
      },
    };
    window.florb = port;
  }, [first, answer]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    assert.deepEqual(await page.locator('.item [aria-label]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['New']);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

// --- Portals (R68): the box report, the clear box, menus over it, the picture during a drag, Add pane here ----------

const portalItem = (id, col, row, w, h, paneId) => ({ id, col, row, w, h, tile: { kind: 'portal', paneId } });
/** The last `portals` message of the page (the browser bridge keeps it). */
const portalReport = page => page.evaluate(() => window.__florbPortals ?? null);
const reportedBox = async (page, itemId) => (await portalReport(page))?.items.find(item => item.itemId === itemId);

await check('a portal reports its box, is a clear box with the tile corner, and a second portal of the pane says so (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 4, 2, 'calendar'), portalItem('p2', 0, 4, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await page.addStyleTag({ url: '/launcher/test-wallpaper.css' });
  await page.waitForFunction(() => window.__florbPortals?.items.length === 2);
  const hole = page.locator('.item .portal-hole').first();
  const rect = await hole.boundingBox();
  const box = await reportedBox(page, 'p1');
  assert(rect !== null && box !== undefined);
  assert.equal(box.paneId, 'calendar');
  assert.equal(box.live, true);
  // The reported box is the box that the page leaves clear, to the pixel.
  for (const [a, b, what] of [[box.x, rect.x, 'x'], [box.y, rect.y, 'y'], [box.width, rect.width, 'width'], [box.height, rect.height, 'height']]) {
    assert(Math.abs(a - b) < 0.5, `${what}: reported ${a}, shown ${b}`);
  }
  // 4 × 2 cells less the tile padding.
  assert(Math.abs(box.width - (4 * 396) / 5 + 8) < 0.5, `width ${box.width}`);
  const corner = parseFloat(await hole.evaluate(element => getComputedStyle(element).borderTopLeftRadius));
  assert(box.radius > 0 && Math.abs(box.radius - corner) < 0.25, `corner: reported ${box.radius}, shown ${corner}`);
  // Clear: the wallpaper shows through, so the pane behind the page shows.
  assert.deepEqual(await pixel(page, Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2)), MAGENTA);
  await page.locator('.portal-hole.note').getByText('Shown elsewhere', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a portal: the menu draws over it; a drag shows its picture and reports it not live, then live at the drop (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await page.waitForFunction(() => window.__florbPortals?.items.length === 1);
  const rect = await page.locator('.portal-hole').boundingBox();
  assert(rect !== null);
  const from = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(600);
  // The long press: the portal's own menu, drawn by the page over the pane.
  const menu = page.locator('.menu');
  await menu.getByText('Open as a mini pane', { exact: true }).waitFor();
  assert.equal(await menu.getByText('Gestures…', { exact: true }).count(), 0, 'a portal has no gestures: the pane takes them');
  const menuBox = await menu.boundingBox();
  assert(menuBox !== null);
  const onTop = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.menu') !== null, [menuBox.x + menuBox.width / 2, menuBox.y + 10]);
  assert(onTop, 'the menu is not on top');
  // The drag: the ghost shows the picture, and the phone hears that the view must hide.
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
  const to = cellCentre(page, 2, 4);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.locator('.ghost .portal-ghost img').waitFor();
  // The picture fills the ghost: the phone sends it in device pixels, never at its pixel size.
  const fit = await page.locator('.ghost .portal-ghost img').evaluate(image => [getComputedStyle(image).objectFit, image.getBoundingClientRect().width, image.parentElement?.getBoundingClientRect().width]);
  assert.equal(fit[0], 'cover');
  assert(Math.abs(fit[1] - fit[2]) < 3, `picture ${fit[1]} in a ghost of ${fit[2]}`);
  await page.waitForFunction(() => window.__florbPortals?.items[0]?.live === false);
  await page.mouse.up();
  await page.waitForFunction(() => window.__florbPortals?.items[0]?.live === true);
  const moved = (await stored(page))['pane:home'].items.find(item => item.id === 'p1');
  assert.notDeepEqual([moved.col, moved.row], [0, 1], 'the portal did not move');
  const after = await reportedBox(page, 'p1');
  const hole = await page.locator('.portal-hole').boundingBox();
  assert(hole !== null && Math.abs(after.x - hole.x) < 0.5 && Math.abs(after.y - hole.y) < 0.5, 'the live box is not the new place');
  // The picture stays until the phone says that the view drew there, then it goes.
  await page.locator('.portal-hole img').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a drag of another tile shows every portal as a picture that slides, and makes them live again at the drop (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await page.waitForFunction(() => window.__florbPortals?.items[0]?.live === true);
  await holdAt(page, await centreOf(page.locator(iconSelector('.tile[aria-label="Camera"]')).first()), cellCentre(page, 3, 5));
  await page.waitForFunction(() => window.__florbPortals?.items[0]?.live === false);
  await page.locator('.portal-hole img').waitFor();
  // A portal with a picture slides like the other tiles; a live one jumps with the view behind the page.
  assert.notEqual(await page.locator('.item:has(.portal)').evaluate(element => getComputedStyle(element).transitionDuration), '0s');
  await lift(page);
  await page.waitForFunction(() => window.__florbPortals?.items[0]?.live === true);
  await page.locator('.portal-hole img').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.item:has(.portal)').evaluate(element => getComputedStyle(element).transitionDuration), '0s');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Add pane here… makes a new Android widgets pane with a portal at the pressed cell, or shows a pane of the layout (R68)', async () => {
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items: [appItem('a', 4, 0, 'camera')] } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  await longPressAt(page, cellCentre(page, 0, 5).x, cellCentre(page, 0, 5).y);
  await page.locator('.menu').getByText('Add pane here…', { exact: true }).click();
  await page.locator('.sheet').getByText('New Android widgets pane', { exact: true }).click();
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('florb.launcher.data') ?? '{}')['pane:home']?.items ?? []).some(item => item.tile.kind === 'portal'));
  const portal = (await stored(page))['pane:home'].items.find(item => item.tile.kind === 'portal');
  assert.deepEqual([portal.col, portal.row, portal.w, portal.h], [0, 5, 4, 2]);
  assert(portal.tile.paneId.startsWith('widgets-'), portal.tile.paneId);
  await page.locator('.tile.portal[aria-label="Android widgets"]').waitFor();
  // A pane of the layout: the off-map pane comes first in the list.
  await longPressAt(page, cellCentre(page, 0, 0).x, cellCentre(page, 0, 0).y);
  await page.locator('.menu').getByText('Add pane here…', { exact: true }).click();
  await page.locator('.sheet .row-label').getByText('Calendar widgets', { exact: true }).click();
  await page.locator('.tile.portal[aria-label="Calendar widgets"]').waitFor();
  const shown = (await stored(page))['pane:home'].items.find(item => item.tile.kind === 'portal' && item.tile.paneId === 'calendar');
  assert.deepEqual([shown.col, shown.row], [0, 0]);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('At a Glance: rows keep their place when the event and the weather come; each part opens its target (R74)', async () => {
  const glance = { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' };
  const items = [{ id: 'g', col: 0, row: 0, w: 5, h: 1, tile: glance }, appItem('cal', 1, 2, 'calendar')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  const rows = () => page.locator('.glance > div').evaluateAll(list => list.map(row => { const r = row.getBoundingClientRect(); return [r.top, r.height]; }));
  await page.locator('.glance').waitFor();
  const first = await rows();
  const tileBox = await page.locator('.glance').boundingBox();
  await page.locator('.glance-weather').getByText('18°').waitFor();
  await page.locator('.glance-title').getByText('Standup').waitFor();
  assert.deepEqual(await rows(), first, 'a row moved when the data came');
  assert.deepEqual(await page.locator('.glance').boundingBox(), tileBox);
  assert.equal(first.length, 3, 'the head, the event row and one status line');
  assert.match(await page.locator('.glance-line').innerText(), /Groceries\s+Next order: Tuesday 9:00/);
  assert.match(await page.locator('.glance-when').innerText(), /^In (19|20|21) min$/);
  await page.locator('.glance').screenshot({ path: join(SHOTS, 'glance.png') });
  await page.screenshot({ path: join(SHOTS, 'glance-home.png') });
  const sent = async (type, part) => {
    const box = await page.locator(part).boundingBox();
    assert(box !== null, `no ${part}`);
    await page.mouse.click(box.x + 4, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const found = requests.map(args => args[1]).filter(request => request?.type === type).at(-1);
    assert(found !== undefined, `no ${type} after a tap on ${part}: ${JSON.stringify(requests.map(args => args[1]?.type))}`);
    return found;
  };
  await sent('openCalendar', '.glance-date');
  assert.equal((await sent('openEvent', '.glance-title')).eventId, 3);
  assert.equal((await sent('webSearch', '.glance-weather')).query, 'weather Amsterdam');
  const mini = await sent('openMiniPane', '.glance-line .glance-part');
  assert.equal(mini.paneId, 'groceries');
  // Settings: two status lines keep the tile's box; the rows fit in it.
  await longPress(page, page.locator('.glance'));
  await page.locator('.menu').getByText('Settings…', { exact: true }).click();
  await page.locator('.sheet').getByLabel('More Status lines').click();
  await page.locator('.sheet-layer').click({ position: { x: 200, y: 40 } });
  assert.equal((await stored(page))['pane:home'].items.find(item => item.id === 'g').tile.lines, 2);
  const after = await rows();
  assert.equal(after.length, 4);
  assert(after.at(-1)[0] + after.at(-1)[1] <= tileBox.y + tileBox.height + 0.5, `the rows overflow the tile: ${JSON.stringify(after)} in ${JSON.stringify(tileBox)}`);
  // Grid menu > Add At a Glance: a full-width row at the first free row.
  await longPressAt(page, cellCentre(page, 2, 5).x, cellCentre(page, 2, 5).y);
  await page.locator('.menu').getByText('Add At a Glance', { exact: true }).click();
  await page.waitForTimeout(200);
  const added = (await stored(page))['pane:home'].items.filter(item => item.tile.kind === 'glance' && item.id !== 'g');
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].col, added[0].row, added[0].w, added[0].h], [0, 1, 5, 1]);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('canvas: tiles anywhere, drag with snap, size and turn handles, layers, add text, taps (R75)', async () => {
  const items = [
    { id: 'cam', x: 40, y: 120, w: 80, h: 96, tile: { kind: 'app', packageName: 'sample.camera' } },
    { id: 'title', x: 24, y: 48, w: 280, h: 56, rotation: -15, tile: { kind: 'text', text: 'Good morning', size: 32, bold: true, align: 'start' } },
    { id: 'box', x: 200, y: 260, w: 176, h: 176, tile: { kind: 'folder', name: 'Tools', tiles: NINE.slice(0, 5).map(name => ({ id: `box:${name}`, tile: { kind: 'app', packageName: name } })), overflow: 'preview' } },
    { id: 'glance', x: 16, y: 600, w: 380, h: 112, tile: { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' } },
  ];
  const { page, context, errors } = await openPage('canvas.html#pane=canvas', { grid: GRID, 'canvas:canvas': { snap: true, items } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  const canvasOf = async () => (await stored(page))['canvas:canvas'];
  const box = id => page.locator('.canvas-item').nth(items.findIndex(item => item.id === id));
  const cam = await box('cam').boundingBox();
  assert.deepEqual([cam.x, cam.y, cam.width, cam.height], [40, 120, 80, 96]);
  await page.locator('.glance-weather').getByText('18°').waitFor();
  await page.screenshot({ path: join(SHOTS, 'canvas.png') });
  // A tap opens the app; a tap on the folder opens it.
  await page.mouse.click(80, 160);
  await page.waitForTimeout(150);
  assert(requests.some(args => args[1]?.type === 'launch' && args[1].packageName === 'sample.camera'), 'no launch');
  await page.mouse.click(288, 348);
  await page.locator('.folder-overlay, .overlay').first().waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  // Long press and drag: the app lands on the 8-pixel grid.
  await page.mouse.move(80, 160);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(100, 180, { steps: 4 });
  await page.mouse.move(117, 181, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const after = (await canvasOf()).items.find(item => item.id === 'cam');
  assert.deepEqual([after.x, after.y], [80, 144]);
  // Size and turn: the size handle grows the box around its centre; the turn handle turns it in steps of 15°.
  await longPress(page, box('box'));
  await page.locator('.menu').getByText('Size and turn', { exact: true }).click();
  const size = await page.locator('.canvas-size').boundingBox();
  await page.mouse.move(size.x + 22, size.y + 22);
  await page.mouse.down();
  await page.mouse.move(size.x + 22 + 16, size.y + 22 + 8, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  let folder = (await canvasOf()).items.find(item => item.id === 'box');
  assert.deepEqual([folder.x, folder.y, folder.w, folder.h], [184, 252, 208, 192]);
  const turn = await page.locator('.canvas-turn').boundingBox();
  const centre = { x: folder.x + folder.w / 2, y: folder.y + folder.h / 2 };
  await page.mouse.move(turn.x + 22, turn.y + 22);
  await page.mouse.down();
  await page.mouse.move(centre.x + 100, centre.y - 100, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  folder = (await canvasOf()).items.find(item => item.id === 'box');
  assert.equal(folder.rotation, 45);
  await page.screenshot({ path: join(SHOTS, 'canvas-edit.png') });
  await page.mouse.click(30, 860);
  // Layers: Send to back puts it first.
  await longPress(page, page.locator('.canvas-item').filter({ hasText: 'Good morning' }));
  await page.locator('.menu').getByText('Send to back', { exact: true }).click();
  assert.equal((await canvasOf()).items[0].id, 'title');
  // Add text at an empty place.
  await longPressAt(page, 200, 500);
  await page.locator('.menu').getByText('Add text', { exact: true }).click();
  await page.locator('.sheet').getByLabel('Text').fill('Hello');
  await page.locator('.sheet').getByLabel('Text').press('Enter');
  const text = (await canvasOf()).items.at(-1);
  assert.equal(text.tile.kind, 'text');
  assert.equal(text.tile.text, 'Hello');
  assert.equal(text.x % 8, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Allow overlap: an app drops on a widget on top, takes its own touches over a widget and a portal, and the portal report says so (R77)', async () => {
  const widgetItem = { id: 'w', col: 0, row: 3, w: 3, h: 2, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } };
  const portalItem = { id: 'p', col: 3, row: 0, w: 2, h: 2, tile: { kind: 'portal', paneId: 'calendar' } };
  const items = [portalItem, appItem('cam', 4, 1, 'camera'), widgetItem, appItem('clock', 4, 6, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: { ...GRID, allowOverlap: true }, 'pane:home': { items } });
  await page.locator('.tile.portal').waitFor();
  await page.waitForTimeout(200);
  // The app over the portal: the page draws it on top and reports its box as a cover.
  const covers = await page.evaluate(() => window.__florbPortals.covers);
  const cam = cellCentre(page, 4, 1);
  assert(covers.some(box => cam.x >= box.x && cam.x <= box.x + box.width && cam.y >= box.y && cam.y <= box.y + box.height), `no cover at the app: ${JSON.stringify(covers)}`);
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.tile')?.getAttribute('aria-label'), cam), 'Camera');
  // Drag the clock onto the widget: it lands there, on top, and the widget stays.
  const from = cellCentre(page, 4, 6);
  const to = cellCentre(page, 1, 4);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = (await stored(page))['pane:home'].items;
  assert.deepEqual([after.find(item => item.id === 'clock').col, after.find(item => item.id === 'clock').row], [1, 4]);
  assert.deepEqual([after.find(item => item.id === 'w').col, after.find(item => item.id === 'w').row], [0, 3]);
  assert.equal(after.at(-1).id, 'clock');
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.tile')?.getAttribute('aria-label'), to), 'Clock');
  await page.screenshot({ path: join(SHOTS, 'overlap.png') });
  // Send to back: the widget now draws over the clock and takes the touch there.
  await longPress(page, page.locator('.tile[aria-label="Clock"]').first());
  await page.locator('.menu').getByText('Send to back', { exact: true }).click();
  await page.waitForTimeout(200);
  assert.equal((await stored(page))['pane:home'].items[0].id, 'clock');
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.tile')?.getAttribute('aria-label'), to), 'Widget');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('without Allow overlap, the menu has no layer entries (R77)', async () => {
  const items = [{ id: 'w', col: 0, row: 3, w: 2, h: 1, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } }, appItem('clock', 4, 6, 'clock')];
  const { page, context, errors } = await openPage('grid.html#pane=home', { grid: GRID, 'pane:home': { items } });
  await longPress(page, page.locator('.tile[aria-label="Clock"]').first());
  assert.equal(await page.locator('.menu').getByText('Bring to front', { exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  await context.close();
});

// --- A drag from the app list onto Home (R87): the grid side of a drag that the phone carries over -----------------

/**
 * Home's grid with Florb's side of the bridge: a port that keeps every request (`window.__requests`) and answers hello
 * with the state. `send` gives the page a launcher event, as the phone sends the `carry` events.
 */
async function openCarryHome(data) {
  const apps = ['camera', 'chrome', 'clock', 'carried'].map(name => ({ packageName: `sample.${name}`, label: name[0].toUpperCase() + name.slice(1), icon: '', ownIcon: '', hidden: false }));
  const state = {
    protocol: 1,
    paneId: 'home',
    panes: [{ id: 'home', x: 0, y: 0, sameOrigin: true, kind: 'grid' }, { id: 'drawer', x: 0, y: -1, sameOrigin: true, kind: 'drawer' }],
    offMap: [],
    apps,
    data,
    insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
    visible: true,
    theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
    recents: { access: false, apps: [], usage: {} },
    notifications: { access: false, counts: {} },
    access: { contacts: false, calendar: false },
    focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
  };
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  context.setDefaultTimeout(5000);
  await context.addInitScript(first => {
    window.__florbInit = first;
    window.__requests = [];
    const port = {
      onmessage: null,
      postMessage(text) {
        const request = JSON.parse(text);
        window.__requests.push(request);
        const value = request.type === 'hello' ? first : null;
        setTimeout(() => port.onmessage?.({ data: JSON.stringify({ type: 'reply', id: request.id, ok: true, value }) }), 0);
      },
    };
    window.florb = port;
    window.__send = event => port.onmessage?.({ data: JSON.stringify(event) });
  }, state);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/launcher/grid.html#pane=home`, { waitUntil: 'domcontentloaded' });
  await page.locator('.item').first().waitFor();
  const send = event => page.evaluate(each => window.__send({ type: 'carry', ...each }), event);
  const requests = type => page.evaluate(kind => window.__requests.filter(request => request.type === kind), type);
  /** The writes of a key, newest last. */
  const writes = async key => (await requests('setData')).filter(request => request.key === key).map(request => request.value);
  /** The centre of the cell `col`, `row`, from the tiles at 0, 0 and 1, 1 (`.item` boxes are cells). */
  const a = await page.locator('.item').nth(0).boundingBox();
  const cell = (col, row) => ({ x: a.x + a.width * (col + 0.5), y: a.y + a.height * (row + 0.5) });
  /** The phone's events of a drag: start, moves with a rest at the last point, then end. */
  const carry = async (path, rest = 400) => {
    await send({ phase: 'start', packageName: 'sample.carried', ...path[0] });
    for (const point of path.slice(1)) {
      await send({ phase: 'move', ...point });
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(rest);
  };
  return { page, context, errors, send, requests, writes, cell, carry };
}

const CARRY_ITEMS = [appItem('camera', 0, 0, 'camera'), appItem('chrome', 1, 0, 'chrome'), folderItem('tools', 3, 0, 1, 1, ['sample.clock', 'sample.camera'])];

await check('a drag from the app list: the app follows the finger over Home, tiles make room, and it lands at the cell (R87)', async () => {
  const { page, context, errors, send, requests, writes, cell, carry } = await openCarryHome({ grid: GRID, 'pane:home': { items: CARRY_ITEMS }, dock: dockOf('phone') });
  // Onto the cell of Chrome: Chrome makes room after the rest, the drop place shows.
  // Left of Chrome's centre, so the drop is a move to its cell, not a folder.
  const at = { ...cell(1, 0), x: cell(1, 0).x - 30 };
  await carry([cell(2, 3), cell(1, 1), at], 500);
  assert(await page.locator('.ghost').isVisible(), 'no ghost');
  assert.equal(await page.locator('.drop-slot:not(.blocked)').count(), 1, 'no drop place');
  await page.screenshot({ path: join(SHOTS, 'carry-drop-place.png') });
  await send({ phase: 'end', ...at });
  await page.waitForTimeout(200);
  const [items] = (await writes('pane:home')).slice(-1).map(value => value.items);
  const landed = items.find(item => item.tile.packageName === 'sample.carried');
  assert.deepEqual(landed && { col: landed.col, row: landed.row }, { col: 1, row: 0 }, `landed: ${JSON.stringify(landed)}`);
  const chrome = items.find(item => item.id === 'chrome');
  assert(chrome.col !== 1 || chrome.row !== 0, 'Chrome did not make room');
  assert.equal(items.length, 4, 'a drop adds one tile');
  assert.deepEqual((await requests('haptic')).map(request => request.kind), ['drop']);
  assert.equal(await page.locator('.ghost').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a drag from the app list: on the centre of an app it makes a folder, into the dock it joins the dock (R87)', async () => {
  const { page, context, errors, send, writes, cell, carry } = await openCarryHome({ grid: GRID, 'pane:home': { items: CARRY_ITEMS }, dock: dockOf('phone') });
  await carry([cell(2, 3), cell(0, 0)], 200);
  assert.equal(await page.locator('.item.merge-target').count(), 1, 'the app under the finger is no merge target');
  await send({ phase: 'end', ...cell(0, 0) });
  await page.waitForTimeout(200);
  const folder = (await writes('pane:home')).slice(-1)[0].items.find(item => item.tile.kind === 'folder' && item.col === 0);
  assert.deepEqual(folder?.tile.tiles.map(entry => entry.tile.packageName), ['sample.camera', 'sample.carried']);
  // The dock: right of its one app.
  const dock = await page.locator('.dock').boundingBox();
  const phone = await page.locator('.dock-slot').first().boundingBox();
  const spot = { x: phone.x + phone.width * 1.6, y: dock.y + dock.height / 2 };
  await carry([cell(2, 3), spot], 300);
  await send({ phase: 'end', ...spot });
  await page.waitForTimeout(200);
  assert.deepEqual((await writes('dock')).slice(-1)[0].map(entry => entry.tile.packageName), ['sample.phone', 'sample.carried']);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a drag from the app list: a folder opens under it, and the drop goes in at the slot (R87, R58)', async () => {
  const { page, context, errors, send, writes, cell, carry } = await openCarryHome({ grid: { ...GRID, folderOpenDelay: 300 }, 'pane:home': { items: CARRY_ITEMS } });
  await carry([cell(2, 3), cell(3, 0)], 700);
  assert.equal(await overlayName(page), 'tools', 'the folder did not open under the drag');
  const slot = await centreOf(page.locator('.overlay-slot').nth(0));
  await send({ phase: 'move', ...slot });
  await page.waitForTimeout(400);
  await send({ phase: 'end', ...slot });
  await page.waitForTimeout(200);
  const tools = (await writes('pane:home')).slice(-1)[0].items.find(item => item.id === 'tools');
  assert.equal(tools.tile.tiles[0].tile.packageName, 'sample.carried', `tiles: ${JSON.stringify(tools.tile.tiles.map(entry => entry.tile.packageName))}`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a drag from the app list: where no drop is possible nothing lands; a cancel adds nothing; a locked Home starts no drag (R87)', async () => {
  const full = [{ id: 'w', col: 0, row: 0, w: 5, h: 7, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } }];
  const { page, context, errors, send, writes, requests, cell, carry } = await openCarryHome({ grid: { ...GRID, allowOverlap: false, dockEnabled: false }, 'pane:home': { items: CARRY_ITEMS } });
  // Over the widget of a full grid, the drop place is blocked, as for a drag on Home.
  await page.evaluate(items => window.__send({ type: 'data', key: 'pane:home', value: { items } }), full);
  await page.waitForTimeout(200);
  await carry([cell(2, 2), cell(2, 4)], 400);
  assert.equal(await page.locator('.drop-slot.blocked').count(), 1, 'no blocked drop place');
  await send({ phase: 'end', ...cell(2, 4) });
  await page.waitForTimeout(200);
  assert.deepEqual(await writes('pane:home'), []);
  assert.deepEqual((await requests('haptic')).map(request => request.kind), []);
  // The system took the touch.
  await page.evaluate(items => window.__send({ type: 'data', key: 'pane:home', value: { items } }), CARRY_ITEMS);
  await carry([cell(2, 3), cell(4, 4)], 300);
  await send({ phase: 'cancel' });
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.ghost').count(), 0);
  assert.deepEqual(await writes('pane:home'), []);
  // Lock layout: no drag starts.
  await page.evaluate(grid => window.__send({ type: 'data', key: 'grid', value: grid }), { ...GRID, lockLayout: true });
  await page.waitForTimeout(200);
  await carry([cell(2, 3), cell(4, 4)], 300);
  assert.equal(await page.locator('.ghost').count(), 0, 'a locked grid shows a ghost');
  await send({ phase: 'end', ...cell(4, 4) });
  await page.waitForTimeout(200);
  assert.deepEqual(await writes('pane:home'), []);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('the app list: a long press shows the menu; keep holding and move hands the app to Home; a locked Home gets Add to Home (R87)', async () => {
  const run = async (grid, finish) => {
    const { page, context, errors } = await openPage('drawer.html', { grid, 'pane:home': { items: [] } });
    // The browser bridge logs each request that it does not answer (bridge.ts).
    const logs = [];
    page.on('console', message => {
      Promise.all(message.args().map(arg => arg.jsonValue())).then(values => logs.push(JSON.stringify(values)), () => undefined);
    });
    const app = await centreOf(page.locator('.drawer-slot').first());
    await page.mouse.move(app.x, app.y);
    await page.mouse.down();
    await page.waitForTimeout(600);
    assert(await page.locator('.menu').isVisible(), 'no menu after the long press');
    // The pager leaves the moves to the page, as on a grid, so a drag can start.
    assert(logs.some(line => line.includes('"holdPager"') && line.includes('"hold":true')), 'the long press does not hold the pager');
    await finish(page, app, logs);
    assert.deepEqual(errors, []);
    return { page, context, logs };
  };
  // A release without a move keeps the menu, with Add to Home.
  let opened = await run(GRID, async (page, _app, logs) => {
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert(await page.locator('.menu').getByText('Add to Home', { exact: true }).isVisible(), 'the menu went at the release');
    assert(logs.at(-1)?.includes('"hold":false'), `the release keeps the pager held: ${logs.at(-1)}`);
  });
  await opened.context.close();
  // A move: the menu goes, and the page asks the phone to carry the app.
  opened = await run(GRID, async (page, app) => {
    await page.mouse.move(app.x + 30, app.y + 40, { steps: 4 });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.menu').count(), 0, 'the menu stays during the drag');
    await page.mouse.up();
    await page.waitForTimeout(200);
  });
  assert(opened.logs.some(line => line.includes('"carryToHome"')), `no carryToHome: ${opened.logs.join(' | ')}`);
  await opened.context.close();
  // A locked Home: no drag, the app goes where Add to Home puts it.
  opened = await run({ ...GRID, lockLayout: true }, async (page, app) => {
    await page.mouse.move(app.x + 30, app.y + 40, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert.equal((await stored(page))['pane:home'].items.length, 1, 'Add to Home added nothing');
  });
  assert(!opened.logs.some(line => line.includes('carryToHome')), 'a locked Home got a drag');
  await opened.context.close();
});

console.log(`screenshots: ${SHOTS}`);

await browser.close();
server.close();
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
