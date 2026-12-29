/** Portals (README R68). */
import { strict as assert } from 'node:assert';
import {
  MAGENTA,
  HOME,
  check,
  openPage,
  phoneState,
  openPhone,
  pixel,
  GRID,
  appItem,
  stored,
  longPressAt,
  iconSelector,
  centreOf,
  holdAt,
  lift,
  cellCentre,
} from './lib.mjs';

// --- Portals (R68): the box report, the clear box, menus over it, the picture during a drag, Add pane here ----------

const portalItem = (id, col, row, w, h, paneId) => ({ id, col, row, w, h, tile: { kind: 'portal', paneId } });
/** The last `portals` message of the page (the browser bridge keeps it). */
const portalReport = page => page.evaluate(() => window.__florbPortals ?? null);
const reportedBox = async (page, itemId) => (await portalReport(page))?.items.find(item => item.itemId === itemId);

check('a portal reports its box, is a clear box with the tile corner, and a second portal of the pane says so (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 4, 2, 'calendar'), portalItem('p2', 0, 4, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('a portal: the menu draws over it; a drag shows its picture and reports it not live, then live at the drop (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('a drag of another tile shows every portal as a picture that slides, and makes them live again at the drop (R68)', async () => {
  const items = [portalItem('p1', 0, 1, 2, 2, 'calendar'), appItem('a', 4, 0, 'camera')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('Add pane here… makes a new Android widgets pane with a portal at the pressed cell, or shows a pane of the layout (R68)', async () => {
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [appItem('a', 4, 0, 'camera')] } });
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

check('a portal that drags before the phone says that it shows gets its picture when the answer comes (R68)', async () => {
  const data = { grid: GRID, 'pane:home': { items: [portalItem('p1', 0, 1, 2, 2, 'calendar')] } };
  const { page, context, send, requests } = await openPhone(HOME, phoneState({ data, offMap: [{ id: 'calendar', label: 'Calendar', sameOrigin: false, kind: 'appWidgets' }] }));
  await holdAt(page, await centreOf(page.locator('.tile.portal')), cellCentre(page, 2, 4));
  assert.deepEqual(await requests('portalSnapshot'), []);
  await send({ type: 'portalStates', seq: (await requests('portals')).at(-1).seq, states: { p1: 'shown' } });
  await page.waitForFunction(() => window.__requests.some(request => request.type === 'portalSnapshot' && request.itemId === 'p1'));
  await lift(page);
  await context.close();
});
