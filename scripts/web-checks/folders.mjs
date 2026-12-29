/** Folders, dynamic folders, focus modes, tags and folder styles. */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import {
  SHOTS,
  origin,
  HOME,
  check,
  newPage,
  fillStorage,
  openPage,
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
  shapeOf,
  sameShape,
  menuTexts,
  sheetRow,
  slotNames,
} from './lib.mjs';

// --- Dynamic folders (R70) and tags (R71) ------------------------------------------------------------------------

check('Add dynamic folder: a preset fills itself, Edit rules changes it live, and nothing else moves (R70)', async () => {
  const items = [appItem('calc', 0, 0, 'clock'), folderItem('Office', 1, 0, 1, 1, NINE.slice(0, 4))];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('focus modes: the grid menu chips switch a mode in place; its tiles lock; the layout keeps every tile (R81)', async () => {
  const items = [appItem('calc', 0, 0, 'clock'), appItem('phone', 1, 0, 'phone'), appItem('maps', 2, 0, 'maps')];
  const data = { grid: GRID, 'pane:home': { items }, dock: dockOf('camera', 'chrome'), focus: { modes: [WORK_MODE] } };
  const { page, context, errors } = await openPage(HOME, data);
  const labels = () => page.locator('.item .tile').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));
  const dock = () => page.locator('.dock .press').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));
  assert.deepEqual(await labels(), ['Clock', 'Phone', 'Maps']);
  const mapsBefore = await page.locator('.item').nth(2).boundingBox();
  await longPressAt(page, 206, 600);
  const chips = page.locator('.menu .menu-chip');
  assert.deepEqual(await chips.allTextContents(), ['No mode', 'Work']);
  assert.equal(await chips.first().getAttribute('aria-checked'), 'true');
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

check('focus modes: a mode hides the At a Glance tile like any tile, and the layout keeps it (R81)', async () => {
  const glance = { id: 'g', col: 0, row: 0, w: 5, h: 1, tile: { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' } };
  const quiet = { id: 'quiet', name: 'Quiet', panes: {}, grids: { home: { hide: ['g'], swap: {} } }, hideApps: [] };
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [glance, appItem('maps', 0, 2, 'maps')] }, focus: { modes: [quiet] } });
  await page.locator('.glance').waitFor();
  await longPressAt(page, 206, 600);
  await page.locator('.menu .menu-chip', { hasText: 'Quiet' }).click();
  await page.locator('.glance').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.item .tile[aria-label="Maps"]').count(), 1);
  assert.deepEqual((await stored(page))['pane:home'].items[0], glance);
  assert.deepEqual(errors, []);
  await context.close();
});

check('focus modes: the app list and its search leave out the apps of the mode, until "Show for 5 minutes" (R81)', async () => {
  const { page, context, errors } = await newPage();
  await fillStorage(context, { 'florb.launcher.data': { grid: GRID, focus: { modes: [WORK_MODE] } }, 'florb.focus': { mode: 'work', allowAppsUntil: null } });
  await page.goto(`${origin}/launcher/drawer.html`);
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

check('focus rules: with a rule, the grid menu offers Auto; a mode by hand holds until Auto (R82)', async () => {
  const night = { ...WORK_MODE, id: 'night', name: 'Night', grids: {}, dock: undefined, when: { match: 'all', conditions: [{ kind: 'charging' }] } };
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [appItem('maps', 0, 0, 'maps')] }, focus: { modes: [WORK_MODE, night] } });
  const chips = page.locator('.menu .menu-chip');
  const selected = () => chips.evaluateAll(all => all.filter(chip => chip.getAttribute('aria-checked') === 'true').map(chip => chip.textContent));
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

check('Tags… on an app, and a dynamic folder of a tag (R71, R70)', async () => {
  const items = [appItem('calc', 0, 0, 'clock')];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('a dynamic folder carries the rules sign, with any style; a folder never does (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 2, 1, NINE.slice(0, 5)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  for (const folderStyle of [{}, { border: false, box: '#ffffff00' }]) {
    const { page, context, errors } = await openPage(HOME, { grid: { ...GRID, folderStyle }, 'pane:home': { items } });
    assert.equal(await page.locator(`${RECENT} .dynamic-mark`).count(), 1, `no sign with ${JSON.stringify(folderStyle)}`);
    assert.equal(await page.locator('.folder-wrap[aria-label="Folder Office"] .dynamic-mark').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

check('a dynamic folder has every setting of a folder in its menu, and its own rules (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 2, 1, NINE.slice(0, 5)), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('Show as its first app on a dynamic folder: the box shows the first app of the rule, a tap opens it (R28, R85)', async () => {
  const items = [{ id: 'r', col: 1, row: 2, w: 1, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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

check('folder styles: the global style, the dynamic style over it and the style of one folder, outside and inside (R85)', async () => {
  const items = [folderItem('Office', 0, 0, 1, 1, NINE), { id: 'r', col: 0, row: 2, w: 2, h: 1, tile: dynamicTile('Recent') }];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items } });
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
