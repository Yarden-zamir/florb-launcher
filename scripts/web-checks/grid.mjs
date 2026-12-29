/** The app grid: tiles, drop places, menus, resize, gestures, overlap, At a Glance. */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import {
  WIDGET_HTML,
  MAGENTA,
  SHOTS,
  origin,
  HOME,
  check,
  openPage,
  pixel,
  GRID,
  NINE,
  appItem,
  folderItem,
  dockOf,
  dynamicTile,
  RECENT,
  stored,
  longPressAt,
  longPress,
  folderSlotCounts,
  shapeOf,
  iconSelector,
  sameShape,
  centreOf,
  holdAt,
  lift,
  cellCentre,
} from './lib.mjs';

/** Stored data with one widget tile of 2 × 2 at the top left of Home. */
const DATA = {
  grid: { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: false, lockLayout: false },
  'pane:home': { items: [{ id: 'w1', col: 0, row: 0, w: 2, h: 2, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } }] },
};

async function openGrid(colorScheme) {
  const session = await openPage(HOME, DATA, { colorScheme, widgetHtml: WIDGET_HTML });
  await session.page.locator('.tile.widget iframe').waitFor();
  // The wallpaper: the launcher pages are transparent, so any other colour under the tile is a box of the frame.
  await session.page.addStyleTag({ url: '/launcher/test-wallpaper.css' });
  return session;
}

for (const colorScheme of ['light', 'dark']) {
  check(`widget tile frame: sandbox, no touches, no box (${colorScheme})`, async () => {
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

check('widget tile: long press menu, one "Nothing" in the tap picker, resize', async () => {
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

check('folder slots follow the span and the density, at every row count (R40)', async () => {
  for (const rows of [4, 7, 10]) {
    const { page, context, errors } = await openPage(HOME, {
      grid: { ...GRID, rows },
      'pane:home': { items: [folderItem('square', 0, 0, 2, 2, NINE), folderItem('tall', 3, 0, 1, 2, NINE.slice(0, 3))] },
    });
    assert.deepEqual(await folderSlotCounts(page), [[3, 3], [1, 3]], `${rows} rows`);
    const icons = await page.locator('.folder-wrap .icon, .folder-wrap .icon-letter').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
    assert(icons.every(width => width > 0 && width <= 54), `icons of ${rows} rows: ${icons}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
  const { page, context } = await openPage(HOME, { grid: { ...GRID, folderDensity: 2 }, 'pane:home': { items: [folderItem('square', 0, 0, 2, 2, NINE)] } });
  assert.deepEqual(await folderSlotCounts(page), [[4, 3]], 'density 2: 4 × 4 slots, 9 apps fill 3 rows');
  await context.close();
});

check('fewer rows move the bottom app at once, with the sheet open; the old count gives the layout back (R42)', async () => {
  const items = [appItem('low', 1, 6, 'camera'), appItem('top', 0, 0, 'chrome'), folderItem('pair', 3, 5, 2, 2, NINE.slice(2, 6))];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });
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

check('icon size of one app: live while the slider moves, stored on release, inside its cell (R41)', async () => {
  const items = [appItem('big', 1, 1, 'camera'), appItem('next', 2, 1, 'chrome'), appItem('below', 1, 2, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });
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

check('Add to Home adds the same app again, and both copies show (R43)', async () => {
  const { page, context, errors } = await openPage('drawer.html', { grid: GRID, 'pane:home': { items: [appItem('first', 0, 0, 'camera')] } });
  for (let copy = 0; copy < 2; copy++) {
    await longPress(page, page.locator('.drawer-slot[aria-label="Camera"]'));
    await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  }
  const copies = (await stored(page))['pane:home'].items.filter(item => item.tile.packageName === 'sample.camera');
  assert.equal(copies.length, 3);
  assert.equal(new Set(copies.map(item => `${item.col},${item.row}`)).size, 3);
  await page.goto(`${origin}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  assert.equal(await page.locator('.tile[aria-label="Camera"]').count(), 3);
  assert.deepEqual(errors, []);
  await context.close();
});

check('a folder box covers the app icons of its cells, and its name lines up with app names (R48)', async () => {
  for (const [columns, rows, folderDensity, showLabels] of [[5, 7, 1.5, true], [4, 6, 1, true], [6, 9, 2, true], [5, 7, 1.5, false]]) {
    const items = [
      appItem('one', 0, 0, 'camera'),
      folderItem('wide', 1, 0, 2, 1, NINE.slice(0, 5)),
      folderItem('small', 3, 0, 1, 1, NINE.slice(0, 4)),
      folderItem('tall', 0, 1, 1, 3, NINE.slice(0, 4)),
      appItem('beside', 1, 3, 'chrome'),
    ];
    const { page, context, errors } = await openPage(HOME, { grid: { ...GRID, columns, rows, folderDensity, showLabels, dockEnabled: false }, 'pane:home': { items } });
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

check('drop places have the box and the corner of what lands there: app, folder, new folder, dock, open folder (R51)', async () => {
  const items = [appItem('a', 0, 0, 'camera'), folderItem('f', 2, 0, 2, 1, NINE.slice(3, 6)), appItem('b', 0, 2, 'chrome'), appItem('c', 4, 6, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } });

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

check('shortcut, contact and link tiles go into folders and the dock, keep their ids, and open from there (R50)', async () => {
  const shortcut = { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'Incognito' };
  const contact = { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi' };
  const link = { kind: 'link', url: 'https://example.com/', label: 'Example' };
  const items = [
    { id: 'mix', col: 0, row: 0, w: 2, h: 1, tile: { kind: 'folder', name: 'Mix', overflow: 'preview', tiles: [{ id: 'c1', tile: contact }, { id: 'a1', tile: { kind: 'app', packageName: 'sample.maps' } }] } },
    { id: 's1', col: 3, row: 0, w: 1, h: 1, tile: shortcut },
  ];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, dock: [{ id: 'l1', tile: link }], 'pane:home': { items } });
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

check('the gesture picker offers "Open the last app", and the gesture asks the phone for it (R27, R60)', async () => {
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [appItem('maps', 0, 0, 'maps')] } });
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

check('the action editor sets "open a pane as a mini pane", and the gesture sends openMiniPane next to the icon (R57)', async () => {
  const items = [appItem('cal', 1, 2, 'calendar'), { ...appItem('maps', 3, 2, 'maps'), gestures: { tap: { kind: 'miniPane', paneId: 'drawer', width: 280, height: 220 } } }];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('the recent apps look and act like a folder: the icon box, the density slots, a name; they open full screen (R31)', async () => {
  const items = [{ id: 'r', col: 0, row: 3, w: 2, h: 1, tile: dynamicTile('Recent') }, folderItem('Office', 2, 3, 1, 1, NINE.slice(0, 4)), appItem('calc', 3, 3, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('rename in the open folder and the open recent apps: in place, Enter keeps, empty and Back keep the old name (R52)', async () => {
  const items = [folderItem('Office', 0, 0, 1, 1, NINE.slice(0, 4)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

for (const scheme of ['light', 'dark']) {
  check(`resize handle: a white arc outside the corner, a large touch area, the dark card menu (${scheme} wallpaper)`, async () => {
    const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [folderItem('square', 1, 1, 2, 2, NINE)] } }, { colorScheme: scheme });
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
check('At a Glance: rows keep their place when the event and the weather come; each part opens its target (R74)', async () => {
  const glance = { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' };
  const items = [{ id: 'g', col: 0, row: 0, w: 5, h: 1, tile: glance }, appItem('cal', 1, 2, 'calendar')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('Allow overlap: an app drops on a widget on top, takes its own touches over a widget and a portal, and the portal report says so (R77)', async () => {
  const widgetItem = { id: 'w', col: 0, row: 3, w: 3, h: 2, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } };
  const portalItem = { id: 'p', col: 3, row: 0, w: 2, h: 2, tile: { kind: 'portal', paneId: 'calendar' } };
  const items = [portalItem, appItem('cam', 4, 1, 'camera'), widgetItem, appItem('clock', 4, 6, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: { ...GRID, allowOverlap: true }, 'pane:home': { items } });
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

check('without Allow overlap, the menu has no layer entries (R77)', async () => {
  const items = [{ id: 'w', col: 0, row: 3, w: 2, h: 1, tile: { kind: 'widget', widget: { html: WIDGET_HTML, hosts: [] } } }, appItem('clock', 4, 6, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
  await longPress(page, page.locator('.tile[aria-label="Clock"]').first());
  assert.equal(await page.locator('.menu').getByText('Bring to front', { exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  await context.close();
});
