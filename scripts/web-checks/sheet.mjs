/** The add sheet and the Florb actions (README R60, R61). */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { SHOTS, check, phoneApp, phoneState, openPhone, DOT_PNG, GRID, appItem, folderItem } from './lib.mjs';

// --- The sheet page (README R60, R61) with a fake native bridge ---------------------------------------------------

/** A launcher state for the sheet: Home, a site at 1, 0, an off-map pane, and a grid with a folder and an app. */
const SHEET_DATA = {
  grid: GRID,
  'pane:home': { items: [appItem('cam', 0, 0, 'camera'), folderItem('Work', 1, 0, 1, 1, ['sample.maps', 'sample.drive'])] },
};
const SHEET_STATE = phoneState({
  paneId: 'florb-sheet',
  panes: [
    { id: 'home', label: 'Home', sameOrigin: true, kind: 'grid', x: 0, y: 0 },
    { id: 'digest', label: 'Digest', sameOrigin: false, kind: 'site', x: 1, y: 0 },
  ],
  offMap: [{ id: 'cal', label: 'Calendar', sameOrigin: false, kind: 'appWidgets' }],
  apps: [phoneApp('camera')],
  data: { ...SHEET_DATA, focus: { modes: [{ id: 'deep-work', name: 'Deep work', panes: {}, grids: {}, hideApps: [] }] } },
});

async function openSheet(hash, change = {}) {
  const session = await openPhone(`sheet.html#${hash}`, { ...SHEET_STATE, ...change });
  await session.page.locator('.fsheet-body').waitFor();
  return session;
}

const preview = (url, change = {}) => ({ type: 'sitePreview', preview: { url, finalUrl: url, hosts: [new URL(url).host], title: null, name: null, themeColor: null, icon: null, error: null, done: false, existing: [], ...change } });

/** The boxes that must not move while the preview comes in. */
const sheetBoxes = page => page.evaluate(() => ['.fsheet-preview', '.fsheet-frame', '.fsheet-name', '.fsheet-status', '.fsheet-tabs', '.fsheet-primary.wide'].map(selector => JSON.stringify(document.querySelector(selector)?.getBoundingClientRect())));

check('add sheet: the preview fills in with no layout shift; name, icon, colour, redirect and sign-in setup (R61)', async () => {
  const url = 'https://shop.example.com/start';
  const { page, context, errors, send, requests } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`);
  // The icon loads from here, so the check does not depend on how fast the runner fails to reach that host (the sheet drops an icon that fails).
  await context.route('https://app.shopcloud.io/icon-192.png', route => route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG }));
  assert.deepEqual((await requests('previewSite')).map(message => message.url), [url]);
  await page.waitForTimeout(260);
  const frame = (await requests('previewFrame')).at(-1);
  assert(frame !== undefined && Math.round(frame.bounds.width) === 104 && Math.round(frame.bounds.height) === 196, `frame ${JSON.stringify(frame)}`);
  const before = await sheetBoxes(page);
  assert.equal(await page.locator('.fsheet-name').inputValue(), 'Example');
  await page.screenshot({ path: join(SHOTS, 'add-sheet-loading.png') });
  await send(preview(url, { hosts: ['shop.example.com', 'login.microsoftonline.com', 'app.shopcloud.io'], finalUrl: 'https://app.shopcloud.io/home', title: 'Shop · Home', themeColor: '#2255aa' }));
  await send(preview(url, { hosts: ['shop.example.com', 'login.microsoftonline.com', 'app.shopcloud.io'], finalUrl: 'https://app.shopcloud.io/home', title: 'Shop · Home', name: 'Shop', themeColor: '#2255aa', icon: 'https://app.shopcloud.io/icon-192.png', done: true }));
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
  const [request] = await requests('addSite');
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

check('add sheet: off the map with a gesture, a link tile in a folder, a mini pane tile, and "Go there" for a site that is a pane (R61)', async () => {
  const url = 'https://digest.example.org/';
  const { page, context, errors, send, requests } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`);
  await page.getByRole('tab', { name: 'Off the map' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Tall' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Double-tap' }).click();
  await page.locator('.fsheet-primary.wide').click();
  let [request] = await requests('addSite');
  assert.equal(request.pane.at, null);
  assert.deepEqual(request.open, { kind: 'mini', size: 'tall' });
  assert.deepEqual(request.writes.gestures.doubleTap, { kind: 'miniPane', paneId: request.pane.id, width: 360, height: 600 });
  assert.equal(request.writes.gestures.swipeUp.kind, 'search', 'the other gestures stay');
  await page.screenshot({ path: join(SHOTS, 'add-sheet-off-map.png') });

  await page.evaluate(() => (window.__requests = []));
  await send(preview(url, { icon: 'https://digest.example.org/apple-touch-icon.png', done: true }));
  await page.getByRole('tab', { name: 'Link tile' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'Work' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'In Florb as a mini pane' }).click();
  await page.locator('.fsheet-primary.wide').click();
  assert.match(await page.locator('.fsheet-problem').innerText(), /in a folder opens in the browser/);
  assert.deepEqual(await requests('addSite'), []);
  await page.locator('.fsheet-chips button', { hasText: 'In the browser' }).click();
  await page.locator('.fsheet-primary.wide').click();
  [request] = await requests('addSite');
  assert.equal(request.pane, null);
  const folder = request.writes['pane:home'].items.find(item => item.id === 'Work');
  assert.deepEqual(folder.tile.tiles.at(-1).tile, { kind: 'link', url, label: 'Example', icon: 'https://digest.example.org/apple-touch-icon.png' });

  await page.evaluate(() => (window.__requests = []));
  await page.locator('.fsheet-chips button', { hasText: 'On the grid' }).click();
  await page.locator('.fsheet-chips button', { hasText: 'In Florb as a mini pane' }).click();
  await page.locator('.fsheet-primary.wide').click();
  [request] = await requests('addSite');
  const tile = request.writes['pane:home'].items.at(-1);
  assert.equal(tile.tile.kind, 'link');
  // The size picked for the off-map pane above stays picked.
  assert.deepEqual(tile.gestures.tap, { kind: 'miniPane', paneId: request.pane.id, width: 360, height: 600 });
  assert.equal(request.pane.at, null);

  await send(preview(url, { existing: [{ id: 'digest', label: 'Digest', onMap: true }], done: true }));
  await page.locator('.fsheet-status button', { hasText: 'Go there' }).click();
  assert.deepEqual((await requests('runFlorbAction')).map(message => message.uri), ['florb://action/pane?pane=digest']);
  assert.deepEqual(errors, []);
  await context.close();
});

check('add sheet in a focus mode: each write keeps the tiles that the mode hides, swaps and shows in the dock (R61, R81)', async () => {
  const url = 'https://digest.example.org/';
  const mode = { id: 'deep-work', name: 'Deep work', panes: {}, hideApps: [], dock: [], grids: { home: { hide: ['Work'], swap: { cam: { kind: 'app', packageName: 'sample.swapped' } } } } };
  const stored = SHEET_DATA['pane:home'].items;
  const { page, context, errors, requests } = await openSheet(`mode=add&url=${encodeURIComponent(url)}`, {
    data: { ...SHEET_DATA, focus: { modes: [mode] } },
    focus: { mode: 'deep-work', allowAppsUntil: null, byHand: true, missing: [] },
  });
  for (const [tab, added] of [['Link tile', 1], ['Portal', 1]]) {
    await page.evaluate(() => (window.__requests = []));
    await page.getByRole('tab', { name: tab }).click();
    await page.locator('.fsheet-primary.wide').click();
    const [request] = await requests('addSite');
    const { items } = request.writes['pane:home'];
    assert.deepEqual(items.slice(0, -added).map(item => [item.id, item.tile.packageName ?? item.tile.name]), stored.map(item => [item.id, item.tile.packageName ?? item.tile.name]), tab);
    assert.equal(items.length, stored.length + added, tab);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

check('add sheet without an address: the clipboard fills the field, Preview loads it (R61)', async () => {
  const { page, context, errors, send, requests } = await openSheet('mode=add');
  assert.equal(await page.locator('.fsheet-primary').isDisabled(), true);
  await send({ type: 'clipboardUrl', url: 'https://news.example.com/a' });
  assert.equal(await page.locator('.fsheet-input').inputValue(), 'https://news.example.com/a');
  await page.locator('.fsheet-input').fill('example.com');
  await page.locator('.fsheet-primary').click();
  await page.locator('.fsheet-preview').waitFor();
  await page.waitForTimeout(50);
  assert.deepEqual((await requests('previewSite')).map(message => message.url), ['https://example.com']);
  assert.deepEqual(errors, []);
  await context.close();
});

check('Florb actions list: every action, Copy and Test send its link; a mini pane asks for a pane and a size (R60)', async () => {
  const { page, context, errors, send, requests } = await openSheet('mode=actions');
  assert.equal(await page.locator('.fsheet-action').count(), 19);
  await page.locator('.fsheet-action[data-kind="search"] .fsheet-action-head').click();
  await page.locator('.fsheet-action[data-kind="search"] button', { hasText: 'Copy' }).click();
  assert.deepEqual((await requests('copyText')).map(message => message.text), ['florb://action/search']);
  await page.locator('.notice', { hasText: 'Copied' }).waitFor();
  await page.locator('.fsheet-action[data-kind="miniPane"] .fsheet-action-head').click();
  const row = page.locator('.fsheet-action[data-kind="miniPane"]');
  assert.equal(await row.locator('button', { hasText: 'Test' }).isDisabled(), true);
  await row.locator('.fsheet-chips button', { hasText: 'Calendar' }).click();
  await row.locator('.fsheet-chips button', { hasText: 'Small' }).click();
  assert.equal(await row.locator('.fsheet-action-uri').innerText(), 'florb://action/miniPane?pane=cal&size=small');
  await row.locator('button', { hasText: 'Test' }).click();
  assert.deepEqual((await requests('runFlorbAction')).map(message => message.uri), ['florb://action/miniPane?pane=cal&size=small']);
  // A focus action picks a mode of the layout (README R81).
  await page.locator('.fsheet-action[data-kind="focus"] .fsheet-action-head').click();
  const focusRow = page.locator('.fsheet-action[data-kind="focus"]');
  await focusRow.locator('.fsheet-chips button', { hasText: 'Deep work' }).click();
  assert.equal(await focusRow.locator('.fsheet-action-uri').innerText(), 'florb://action/focus?mode=deep-work');
  await page.screenshot({ path: join(SHOTS, 'florb-actions.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

check('create shortcut picker: a folder action makes a shortcut named after the folder (R60)', async () => {
  const { page, context, errors, send, requests } = await openSheet('mode=shortcut');
  const row = page.locator('.fsheet-action[data-kind="folder"]');
  await row.locator('.fsheet-action-head').click();
  await row.locator('.fsheet-chips button', { hasText: 'Home' }).click();
  await row.locator('.fsheet-chips button', { hasText: 'Work' }).click();
  await row.locator('button', { hasText: 'Make shortcut' }).click();
  assert.deepEqual(await requests('shortcutDone'), [{ type: 'shortcutDone', uri: 'florb://action/folder?pane=home&item=Work', label: 'Work', id: (await requests('shortcutDone'))[0].id }]);
  await page.screenshot({ path: join(SHOTS, 'shortcut-picker.png') });
  assert.deepEqual(errors, []);
  await context.close();
});
