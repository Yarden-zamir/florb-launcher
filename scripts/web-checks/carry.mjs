/** A drag from the app list onto Home (README R87). */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import {
  WIDGET_HTML,
  SHOTS,
  HOME,
  check,
  openPage,
  phoneApp,
  phoneState,
  openPhone,
  GRID,
  appItem,
  folderItem,
  dockOf,
  stored,
  centreOf,
  overlayName,
} from './lib.mjs';

// --- A drag from the app list onto Home (R87): the grid side of a drag that the phone carries over -----------------

/**
 * Home's grid on a phone. `send` gives the page a `carry` event.
 */
async function openCarryHome(data) {
  const session = await openPhone(HOME, phoneState({ apps: ['camera', 'chrome', 'clock', 'carried'].map(name => phoneApp(name)), data }));
  const { page, requests } = session;
  await page.locator('.item').first().waitFor();
  const send = event => session.send({ type: 'carry', ...event });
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
  return { ...session, send, writes, cell, carry };
}

const CARRY_ITEMS = [appItem('camera', 0, 0, 'camera'), appItem('chrome', 1, 0, 'chrome'), folderItem('tools', 3, 0, 1, 1, ['sample.clock', 'sample.camera'])];

check('a drag from the app list: the app follows the finger over Home, tiles make room, and it lands at the cell (R87)', async () => {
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

check('a drag from the app list: on the centre of an app it makes a folder, into the dock it joins the dock (R87)', async () => {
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

check('a drag from the app list: a folder opens under it, and the drop goes in at the slot (R87, R58)', async () => {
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

check('a drag from the app list: where no drop is possible nothing lands; a cancel adds nothing; a locked Home starts no drag (R87)', async () => {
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

check('the app list: a long press shows the menu; keep holding and move hands the app to Home; a locked Home gets Add to Home (R87)', async () => {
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
