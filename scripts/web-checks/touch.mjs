/** Drags with touch in folders and out of them, and folders that open under a drag. */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import {
  SHOTS,
  HOME,
  check,
  openPage,
  appItem,
  folderItem,
  dynamicTile,
  RECENT,
  stored,
  longPress,
  centreOf,
  lift,
  slotNames,
  overlayName,
} from './lib.mjs';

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
  const { page, context, errors } = await openPage(HOME, { grid: BIG_GRID, 'pane:home': { items }, ...more }, { hasTouch: true });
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

check('touch: reorder an app in a big open folder (R6)', async () => {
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

check('touch: after a folder closes on its second page, drags in the next open folder still work (R6)', async () => {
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

check('touch: move an app to the next page of the open folder at its edge (R6)', async () => {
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

check('touch: drag an app out of a big open folder to a free cell (R6)', async () => {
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

check('touch: reorder an app inside a large folder tile, drag one out to the grid and one onto another folder (R6)', async () => {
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

check('touch: drag a recent app out of the open recent apps to the grid (R6, R31)', async () => {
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

check('touch: drag a recent app out of the recent apps tile to the grid (R6, R31)', async () => {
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

check('touch: a drag that rests on a folder opens it, and drops at the slot under the finger (R58)', async () => {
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

check('touch: a short pass over a folder opens nothing; a quick drop adds to the end (R6, R58)', async () => {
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

check('touch: in a folder that opened under the drag, edge paging drops on page 2 (R58)', async () => {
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

check('touch: a drag out of a folder that opened under it closes it and drops on the grid (R58)', async () => {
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

check('touch: a folder that opens away from the finger stays open until the finger comes in (R58)', async () => {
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

check('touch: a dock app and an app from another open folder go to a place in a folder that opens (R58)', async () => {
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

check('touch: an app that drops on a dynamic folder goes first in it as a pin; Leave out hides an app (R70)', async () => {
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
