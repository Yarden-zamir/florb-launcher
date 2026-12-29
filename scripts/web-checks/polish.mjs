/** Back, gestures that end badly, accessibility, and every page at the sizes that phones have. */
import { strict as assert } from 'node:assert';
import {
  HOME,
  check,
  openPage,
  phoneApp,
  phoneState,
  openPhone,
  DOT_PNG,
  GRID,
  NINE,
  appItem,
  folderItem,
  dockOf,
  dynamicTile,
  stored,
  longPressAt,
  longPress,
  centreOf,
  holdAt,
  lift,
  cellCentre,
} from './lib.mjs';

const TWO_APPS = { grid: GRID, dock: dockOf('phone'), 'pane:home': { items: [appItem('camera', 0, 0, 'camera'), appItem('chrome', 1, 0, 'chrome'), folderItem('Work', 2, 0, 1, 1, NINE.slice(0, 4))] } };
const phoneWith = (data, change = {}) => phoneState({ apps: ['camera', 'chrome', 'clock', 'calendar', 'phone'].map(name => phoneApp(name)), data, ...change });

/** What the page told the launcher last. */
const lastOf = async (requests, type, field) => (await requests(type)).at(-1)?.[field];
const chooseEntry = async (page, locator, label) => {
  await longPress(page, locator);
  await page.locator('.menu').getByText(label, { exact: true }).click();
};

check('Back closes every sheet, menu and tool of the grid, one at a time, and tells the launcher (R12)', async () => {
  const glance = { id: 'g', col: 0, row: 2, w: 5, h: 1, tile: { kind: 'glance', lines: 0, units: 'celsius' } };
  const dynamic = { id: 'd', col: 0, row: 3, w: 2, h: 1, tile: dynamicTile('Recent') };
  const data = { ...TWO_APPS, 'pane:home': { items: [...TWO_APPS['pane:home'].items, glance, dynamic] } };
  const { page, context, errors, send, requests } = await openPhone(HOME, phoneWith(data));
  await page.locator('.item').first().waitFor();
  const camera = page.locator('.tile[aria-label="Camera"]');
  const folder = page.locator('[aria-label="Folder Work"]');
  const grid = async label => {
    await longPressAt(page, 206, 560);
    await page.locator('.menu').getByText(label, { exact: true }).click();
  };
  const settings = async label => {
    await grid('Grid settings');
    await page.locator('.sheet').getByText(label, { exact: true }).click();
  };
  const layers = [
    ['the menu', () => longPress(page, camera), '.menu'],
    ['Grid settings', () => grid('Grid settings'), '.sheet'],
    ['Folder style', () => settings('Folder style…'), '.sheet'],
    ['Dynamic folder style', () => settings('Dynamic folder style…'), '.sheet'],
    ['the style of one folder', () => chooseEntry(page, folder, 'Style…'), '.sheet'],
    ['At a Glance', () => chooseEntry(page, page.locator('.glance-tile'), 'Settings…'), '.sheet'],
    ['the rules', () => chooseEntry(page, page.locator('[aria-label="Dynamic folder Recent"], [aria-label^="Recent:"]').first(), 'Edit rules…'), '.sheet'],
    ['Tags', () => chooseEntry(page, camera, 'Tags…'), '.sheet'],
    ['Gestures', () => grid('Gestures…'), '.sheet'],
    ['Add dynamic folder', () => grid('Add dynamic folder…'), '.sheet'],
    ['Add pane', () => grid('Add pane here…'), '.sheet'],
    ['the icon size', () => chooseEntry(page, camera, 'Icon size…'), '.scale-bar'],
    ['Resize', () => chooseEntry(page, folder, 'Resize'), '.resize-frame'],
    ['the open folder', () => folder.click(), '.overlay'],
  ];
  for (const [name, open, selector] of layers) {
    await open();
    await page.locator(selector).waitFor();
    assert.equal(await lastOf(requests, 'backLayer', 'open'), true, `${name}: Back goes past it`);
    assert.equal(await lastOf(requests, 'holdPager', 'hold'), selector !== '.menu', `${name}: the pager`);
    await send({ type: 'back' });
    await page.locator(selector).waitFor({ state: 'detached' }).catch(() => assert.fail(`${name}: Back does not close it`));
    assert.equal(await lastOf(requests, 'backLayer', 'open'), false, `${name}: still a layer`);
    assert.equal(await lastOf(requests, 'holdPager', 'hold'), false, `${name}: the pager is still held`);
  }
  // A picker inside a sheet: Back goes to the sheet, then closes it. Home closes all at once.
  await grid('Gestures…');
  await page.locator('.sheet').getByText('Double-tap', { exact: true }).click();
  await page.locator('.sheet').getByText('Open an app…', { exact: true }).click();
  await page.locator('.sheet[aria-label="Open which app?"]').waitFor();
  await send({ type: 'back' });
  await page.locator('.sheet[aria-label="Gestures: Double-tap"]').waitFor();
  await send({ type: 'back' });
  await page.locator('.sheet[aria-label="Gestures"]').waitFor();
  await send({ type: 'home', again: false });
  await page.locator('.sheet').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
});

check('Back in search closes its menu and its settings before the search, over a grid and in its own pane (R12, R34)', async () => {
  const { page, context, errors, send, requests } = await openPhone('search.html#pane=search', phoneWith(TWO_APPS, { paneId: 'search' }));
  await page.locator('input.search').fill('cam');
  await longPress(page, page.locator('.search-row').first());
  await page.locator('.menu').waitFor();
  await send({ type: 'back' });
  await page.locator('.menu').waitFor({ state: 'detached' });
  assert.equal(await page.locator('input.search').inputValue(), 'cam', 'Back took the query with the menu');
  await send({ type: 'back' });
  await page.waitForFunction(() => document.querySelector('input.search')?.value === '');
  assert.equal(await lastOf(requests, 'backLayer', 'open'), false);
  await page.locator('.search-settings-link').click();
  await page.locator('.sheet').waitFor();
  await send({ type: 'back' });
  await page.locator('.sheet').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [name, finish] of [
  ['the page hides', ({ send }) => send({ type: 'visible', visible: false })],
  ['Home', ({ send }) => send({ type: 'home', again: false })],
  ['the system takes the touch', ({ touch }) => touch('touchCancel')],
]) {
  check(`a long press and a drag that end without a lift (${name}) release the pager and drop nothing (R6)`, async () => {
    for (const moves of [0, 6]) {
      const session = await openPhone(HOME, phoneWith(TWO_APPS), { hasTouch: true });
      const { page, context, errors, requests } = session;
      await page.locator('.item').first().waitFor();
      const cdp = await context.newCDPSession(page);
      const touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((point, id) => ({ ...point, id })) });
      const from = await centreOf(page.locator('.tile[aria-label="Camera"]'));
      await touch('touchStart', from);
      await page.waitForTimeout(500);
      assert.equal(await lastOf(requests, 'holdPager', 'hold'), true, 'the long press does not hold the pager');
      for (let step = 1; step <= moves; step++) {
        await touch('touchMove', { x: from.x, y: from.y + step * 40 });
        await page.waitForTimeout(20);
      }
      if (moves > 0) {
        await page.locator('.ghost').waitFor();
        // A second finger changes nothing.
        await touch('touchStart', { x: from.x, y: from.y + moves * 40 }, { x: 300, y: 700 });
        assert.equal(await page.locator('.ghost').count(), 1, 'a second finger ended the drag');
      }
      await finish({ ...session, touch });
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.ghost, .item.lifted').count(), 0, 'the drag goes on');
      assert.equal(await lastOf(requests, 'holdPager', 'hold'), false, 'the pager stays held');
      assert.deepEqual(await requests('setData'), [], 'a lost drag changed the layout');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

check('a carried drag ends when Home leaves the screen (R87)', async () => {
  const { page, context, send, requests } = await openPhone(HOME, phoneWith(TWO_APPS));
  await page.locator('.item').first().waitFor();
  await send({ type: 'carry', phase: 'start', packageName: 'sample.clock', x: 200, y: 500 });
  await page.locator('.ghost').waitFor();
  await send({ type: 'visible', visible: false });
  await page.locator('.ghost').waitFor({ state: 'detached' });
  assert.equal(await lastOf(requests, 'holdPager', 'hold'), false);
  await context.close();
});

check('a slow tap on a button is a tap; a short move up on a tile with a swipe is neither a tap nor a long press', async () => {
  const items = [{ ...appItem('camera', 0, 0, 'camera'), gestures: { swipeUp: { kind: 'notifications' } } }];
  const { page, context, requests } = await openPhone(HOME, phoneWith({ grid: GRID, 'pane:home': { items } }));
  const camera = await centreOf(page.locator('.tile[aria-label="Camera"]'));
  await page.mouse.move(camera.x, camera.y);
  await page.mouse.down();
  await page.mouse.move(camera.x, camera.y - 18, { steps: 3 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.menu').count(), 0, 'a menu opened under a moving finger');
  await page.mouse.up();
  assert.deepEqual(await requests('launch'), [], 'a move of 18 px opened the app');
  await longPressAt(page, 206, 560);
  const entry = await centreOf(page.locator('.menu').getByText('Grid settings', { exact: true }));
  await longPressAt(page, entry.x, entry.y);
  await page.locator('.sheet').waitFor();
  await context.close();
});

check('an icon that drew without a load event is no repair in the diagnostic log (R62, R69)', async () => {
  const icon = `data:image/png;base64,${DOT_PNG.toString('base64')}`;
  const apps = [phoneApp('camera', { icon, ownIcon: icon }), phoneApp('chrome', { icon: 'data:image/png;base64,AAAA', ownIcon: icon })];
  const { page, context, send, requests } = await openPhone(HOME, phoneState({ apps, visible: false, data: { grid: GRID, 'pane:home': { items: TWO_APPS['pane:home'].items.slice(0, 2) } } }), {
    // The cached file was complete before the listener was there: the page never hears of the load.
    beforeLoad: ({ context: window }) => window.addInitScript(() => document.addEventListener('load', event => event.target instanceof HTMLImageElement && event.stopImmediatePropagation(), true)),
  });
  await page.waitForFunction(() => [...document.querySelectorAll('img.icon')].every(image => image.complete && image.naturalWidth > 0));
  await send({ type: 'visible', visible: true });
  await page.waitForTimeout(100);
  assert.equal(await page.locator('img.icon.pending').count(), 0, 'the tile of a slow load stays');
  assert.deepEqual(await requests('diagnostic'), []);
  await context.close();
});

check('fields and tiles of a newer Florb survive a change on the page; the unknown tile shows and says why', async () => {
  const clock = { id: 'n', col: 2, row: 2, w: 2, h: 2, tile: { kind: 'clock', face: 'round' }, newer: 1 };
  const items = [{ ...appItem('camera', 0, 0, 'camera'), newer: 'item' }, clock];
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items, newer: 'pane' } });
  const unknown = page.locator('[aria-label="Needs a newer Florb"]');
  await unknown.click();
  await page.locator('.notice').getByText('newer Florb', { exact: false }).waitFor();
  await holdAt(page, await centreOf(page.locator('.tile[aria-label="Camera"]')), cellCentre(page, 0, 4));
  await lift(page);
  assert.deepEqual((await stored(page))['pane:home'], { items: [{ ...items[0], row: 4 }, clock], newer: 'pane' });
  assert.deepEqual(errors, []);
  await context.close();
});

check('a keyboard and TalkBack: tiles, menus and sheets have names and roles, take the focus and act without a finger', async () => {
  const { page, context, errors, send, requests } = await openPhone(HOME, phoneWith(TWO_APPS));
  const camera = page.getByRole('button', { name: 'Camera', exact: true });
  await camera.focus();
  await page.keyboard.press('Enter');
  assert.equal((await requests('launch')).length, 1, 'Enter does not open the app');
  await longPress(page, camera);
  await page.getByRole('menu').waitFor();
  assert(await page.evaluate(() => document.querySelector('.menu')?.contains(document.activeElement)), 'the focus stays behind the menu');
  await page.getByRole('menuitem', { name: 'Tags…' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Tags of Camera' }).waitFor();
  await send({ type: 'back' });
  await longPressAt(page, 206, 560);
  await page.getByRole('menuitem', { name: 'Grid settings' }).click();
  const dock = page.getByRole('switch', { name: 'Dock', exact: true });
  await dock.focus();
  await page.keyboard.press(' ');
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label=Dock]')?.getAttribute('aria-checked') === 'false');
  assert.equal((await requests('setData')).filter(request => request.key === 'grid').length, 1, 'one key press, more than one tap');
  assert.deepEqual(errors, []);
  await context.close();
});

check('text size 1 to 2 (--font-scale): no icon of the grid moves, names stay in their cells, and every control stays on the screen', async () => {
  const items = [...NINE.slice(0, 5).map((name, col) => appItem(name, col, 0, name.slice(7))), folderItem('Work', 0, 1, 2, 2, NINE), appItem('below', 0, 3, 'camera')];
  const data = { grid: GRID, dock: dockOf('phone'), 'pane:home': { items } };
  const resize = (page, scale) => page.evaluate(value => document.documentElement.style.setProperty('--font-scale', value), String(scale));
  const outside = page =>
    page.evaluate(() => [...document.querySelectorAll('button, input, [role=button], [role=switch]')].filter(element => element.getBoundingClientRect().right > innerWidth || element.getBoundingClientRect().left < 0).map(element => element.className));
  const { page, context } = await openPage(HOME, data);
  const boxes = selector => page.locator(selector).evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
  const icons = await boxes('.item .icon, .folder-box, .dock .icon');
  const [small] = await boxes('.tile .label');
  for (const scale of [1.3, 2]) {
    await resize(page, scale);
    assert.deepEqual(await boxes('.item .icon, .folder-box, .dock .icon'), icons, `text size ${scale} moved an icon`);
    const [label] = await boxes('.tile .label');
    assert(label.height > small.height, 'the name does not grow');
    const [cell] = await boxes('.item');
    assert(label.bottom <= cell.bottom + 0.5, `the name leaves its cell at ${scale}`);
  }
  await longPressAt(page, 206, 760);
  await page.locator('.menu').getByText('Grid settings', { exact: true }).click();
  assert.deepEqual(await outside(page), []);
  await context.close();
  for (const [file, wait] of [['drawer.html', '.drawer-slot'], ['search.html#pane=search', '.search-hint'], ['sheet.html#mode=actions', '.fsheet-body']]) {
    const session = await openPhone(file, phoneWith(data), { viewport: { width: 320, height: 568 } });
    await session.page.locator(wait).first().waitFor();
    await resize(session.page, 2);
    assert.deepEqual(await outside(session.page), [], file);
    await session.context.close();
  }
});

check('on a light wallpaper the app list keeps light names on its dark cover', async () => {
  const { page, context } = await openPhone('drawer.html', phoneWith(TWO_APPS, { theme: { lightWallpaper: true, palette: null } }));
  const colour = await page.locator('.drawer-slot .label').first().evaluate(element => getComputedStyle(element).color);
  assert.equal(colour, 'rgb(255, 255, 255)');
  await context.close();
});

check('typing in search over 300 apps shows each answer within a frame or two', async () => {
  const apps = Array.from({ length: 300 }, (_, index) => phoneApp(`app${index}`, { label: `${['Photo', 'Music', 'הודעות', 'Bank'][index % 4]} ${index}` }));
  const { page, context } = await openPhone('search.html#pane=search', phoneState({ paneId: 'search', apps, data: {} }));
  await page.locator('.search-hint').waitFor();
  const times = await page.evaluate(async () => {
    const input = document.querySelector('input.search');
    const all = [];
    for (const text of ['p', 'ph', 'pho', 'phot', 'photo', 'photo 1', 'm', 'mu', 'music 20', 'הו']) {
      input.value = text;
      const start = performance.now();
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      all.push(performance.now() - start);
    }
    return all.sort((a, b) => a - b);
  });
  assert((await page.locator('.search-title').first().textContent()).startsWith('הודעות'));
  assert(times[5] < 60, `the median key press takes ${times[5].toFixed(1)} ms`);
  await context.close();
});

check('a sheet stays over the keyboard, with its field in sight (R91)', async () => {
  const { page, context, send } = await openPhone(HOME, phoneWith(TWO_APPS));
  await page.locator('.item').first().waitFor();
  await chooseEntry(page, page.locator('.tile[aria-label="Camera"]'), 'Tags…');
  const field = page.getByLabel('New tag');
  await field.click();
  await send({ type: 'insets', insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 320, dots: 0 } });
  await page.waitForTimeout(100);
  const box = await field.boundingBox();
  assert(box !== null && box.y + box.height < 915 - 320, `the keyboard covers the field at ${box?.y}`);
  await context.close();
});
