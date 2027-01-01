#!/usr/bin/env node
// Browser checks of the layout editor (web/editor/dist) in headless Chromium. The API is the sync server's own code
// (server/api.ts, bundled with rolldown) on memory storage, so the editor reads and writes what the real server would.
// They cover the Android widget pane extras of README R73: size limits from the phone's widget report, adding a box
// from the provider list, and the pane background; and the Focus modes card of README R81 to R83.
//
//   npm run build:editor && node scripts/editor-checks.mjs
//
// playwright-core starts chrome-headless-shell from the Playwright browser cache (see scripts/web-checks.mjs).
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'rolldown';
import { nodeLive } from './live-node.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assets = join(root, 'web/editor/dist');
const work = mkdtempSync(join(tmpdir(), 'florb-editor-checks-'));
const SHOTS = join(tmpdir(), 'florb-web-checks');
mkdirSync(SHOTS, { recursive: true });

// The server code and the seed layout, from their TypeScript sources.
const entry = join(work, 'entry.ts');
writeFileSync(
  entry,
  `export { handleApi } from ${JSON.stringify(join(root, 'server/api.ts'))};
export { acceptLive, closeLive, liveOf } from ${JSON.stringify(join(root, 'server/live.ts'))};
export { LIVE_PING, LIVE_PONG } from ${JSON.stringify(join(root, 'src/remote/protocol.ts'))};
export { seedConfig } from ${JSON.stringify(join(root, 'src/seed.ts'))};
export { newAndroidWidgetPane } from ${JSON.stringify(join(root, 'src/config.ts'))};`,
);
await build({ input: entry, platform: 'node', logLevel: 'warn', output: { file: join(work, 'entry.mjs'), format: 'esm' } });
const { handleApi, acceptLive, closeLive, liveOf, LIVE_PING, LIVE_PONG, seedConfig, newAndroidWidgetPane } = await import(pathToFileURL(join(work, 'entry.mjs')).href);

const data = new Map();
const storage = {
  get: async key => structuredClone(data.get(key)),
  put: async (key, value) => void data.set(key, structuredClone(value)),
  delete: async key => data.delete(key),
};
const live = nodeLive({ ping: LIVE_PING, pong: LIVE_PONG, onClose: socket => closeLive(live.state, storage, socket, Date.now()) });
const apiContext = () => ({ identity: { name: 'checks' }, now: Date.now(), newId: () => crypto.randomUUID(), fetch, live: liveOf(live.state, Date.now()) });
/** A call of the phone: a write here reaches the open editor through its live socket. */
const call = async (method, path, body) => {
  const request = new Request(`http://editor.test${path}`, { method, headers: { 'content-type': 'application/json', 'x-florb-client': 'phone' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handleApi(storage, request, apiContext());
  return { status: response.status, body: await response.json() };
};

const CLOCK = 'com.example.clock/.DigitalWidget';
const WEATHER = 'com.example.weather/.NowWidget';
const seed = seedConfig([]);
const pane = { ...newAndroidWidgetPane(null, 'aw'), label: 'Widgets' };
const layout = { ...seed, panes: [...seed.panes, { ...pane, appWidgets: { ...pane.appWidgets, items: [{ id: 'w1', col: 0, row: 0, w: 2, h: 1, widgets: [CLOCK] }] } }] };
assert.equal((await call('PUT', '/api/config', { baseRevision: 0, editedAt: 1, client: 'phone', config: layout })).status, 200);
// The same numbers as AppWidgetGridTest.kt: cells of 100 × 120 dp in a pane of 440 × 776 dp.
const rules = { minResizeWidth: 0, minResizeHeight: 0, maxResizeWidth: 0, maxResizeHeight: 0, targetCellWidth: 0, targetCellHeight: 0, paddingWidth: 0, paddingHeight: 0 };
const report = {
  providers: [
    { ...rules, provider: CLOCK, label: 'Clock', app: 'Example clock', minWidth: 180, minHeight: 100, minResizeWidth: 100, minResizeHeight: 50, maxResizeWidth: 330, maxResizeHeight: 250, resize: 'both' },
    { ...rules, provider: WEATHER, label: 'Weather now', app: 'Example weather', minWidth: 140, minHeight: 40, targetCellWidth: 3, targetCellHeight: 1, resize: 'none' },
  ],
  panes: { aw: { width: 440, height: 776 } },
};
assert.equal((await call('PUT', '/api/widgets', report)).status, 200);
assert.equal((await call('PUT', '/api/apps', { apps: [{ label: 'Kiwi', packageName: 'com.example.kiwi' }] })).status, 200);

/** The Access session of the browser ended. */
let signedOut = false;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const url = new URL(req.url ?? '/', 'http://editor.test');
  if (signedOut && url.pathname.startsWith('/api/')) {
    // Access answers an ended session with a redirect to its login.
    res.writeHead(302, { location: 'http://login.test/' }).end();
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    const request = new Request(url, { method: req.method, headers: { 'content-type': 'application/json', 'x-florb-client': String(req.headers['x-florb-client'] ?? '') }, body: chunks.length > 0 ? Buffer.concat(chunks) : undefined });
    const response = await handleApi(storage, request, apiContext());
    res.writeHead(response.status, { 'content-type': 'application/json' }).end(await response.text());
    return;
  }
  const path = normalize(decodeURIComponent(url.pathname));
  const file = join(assets, path.endsWith('/') ? `${path}index.html` : path);
  if (!file.startsWith(assets) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end('Run npm run build:editor first.');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
server.on('upgrade', (req, socket, head) => {
  if (signedOut) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const client = new URL(req.url ?? '/', 'http://editor.test').searchParams.get('client') ?? '';
  live.upgrade(req, socket, head, ws => acceptLive(live.state, storage, ws, { identity: 'checks', client }, Date.now()));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert(address !== null && typeof address === 'object');

const browser = await chromium.launch().catch(problem => {
  console.error(`${problem instanceof Error ? problem.message : String(problem)}\nInstall the browser once: npx playwright-core install --only-shell chromium`);
  process.exit(1);
});
const failures = [];
const only = process.env.CHECKS;
async function check(name, run) {
  if (only !== undefined && !name.includes(only)) {
    return;
  }
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (problem) {
    failures.push(name);
    console.log(`FAIL ${name}\n     ${problem instanceof Error ? problem.message : String(problem)}`);
  }
}

const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
context.setDefaultTimeout(5_000);
// The fonts come from Google; the checks run without the network.
await context.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
const pageErrors = [];
async function openEditor() {
  const opened = await context.newPage();
  opened.on('pageerror', problem => pageErrors.push(problem.message));
  await opened.goto(`http://127.0.0.1:${address.port}/editor/`);
  await opened.locator('.topbar').waitFor();
  return opened;
}
let page = await openEditor();

const stored = async () => (await call('GET', '/api/config')).body.current;
/** Clicks Save (or runs `press`) and answers the next version on the server. */
async function save(press = () => page.getByRole('button', { name: 'Save' }).click()) {
  const { revision } = await stored();
  await press();
  for (let tries = 0; tries < 50; tries++) {
    const current = await stored();
    if (current.revision !== revision) {
      return current;
    }
    await page.waitForTimeout(50);
  }
  throw new Error('The save never reached the server');
}
await page.locator('[data-tip^="Widgets, off the map"]').click();
const phone = page.locator('.widget-grid-phone');
await phone.waitFor();
const boxes = phone.locator('.widget-grid-box');

await check('a box resizes only within the limits of its widgets, from the phone report (R73)', async () => {
  await page.getByText('The cells and the size limits are those of the phone.').waitFor();
  await boxes.first().click();
  await page.getByText('Size limits: 1 to 3 columns, 1 to 2 rows.').waitFor();
  assert.equal(await phone.locator('.widget-grid-handle').count(), 8);
  const handle = await phone.locator('.widget-grid-handle.right').boundingBox();
  assert(handle !== null);
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 400, handle.y + 9, { steps: 8 });
  await page.mouse.up();
  assert.equal((await boxes.first().locator('.widget-grid-size').textContent())?.trim(), '3 × 1');
});

await check('a click on an empty cell lists the phone widgets; a pick adds a box of its default size there (R73)', async () => {
  // Row 3, column 1: the 14th cell of a 4-column grid.
  await phone.locator('.widget-grid-cell').nth(13).click();
  await page.getByText('Add a widget box').waitFor();
  await page.getByPlaceholder('Search widgets').fill('weather');
  const rows = page.locator('.widget-provider-list button');
  assert.equal(await rows.count(), 1);
  assert.match((await rows.first().textContent()) ?? '', /Example weather · 2 × 1/);
  await rows.first().click();
  assert.equal(await boxes.count(), 2);
  // The phone's label, not the class name.
  assert.equal(await boxes.nth(1).locator('.widget-grid-label').textContent(), 'Weather now');
  await page.getByText('The widgets do not resize: 2 × 1 cells.').waitFor();
  assert.equal(await phone.locator('.widget-grid-handle').count(), 0);
});

await check('the pane background: none, the card colour, a colour with its opacity, also on the preview (R73)', async () => {
  const background = page.locator('.seg[aria-label="Background"]');
  await background.getByRole('button', { name: 'Card' }).click();
  assert.equal(await phone.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(46, 46, 50, 0.97)');
  await background.getByRole('button', { name: 'Colour' }).click();
  assert.equal(await phone.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0.5)');
  await page.screenshot({ path: join(SHOTS, 'editor-widget-pane.png'), fullPage: true });
});

await check('Save writes the new box, the new size and the background to the server', async () => {
  const current = await save();
  assert.equal(current.revision, 2);
  const stored = current.config.panes.find(candidate => candidate.id === 'aw').appWidgets;
  assert.equal(stored.background, '#00000080');
  assert.deepEqual(
    stored.items.map(item => [item.id, item.col, item.row, item.w, item.h, item.widgets[0]]),
    [
      ['w1', 0, 0, 3, 1, CLOCK],
      ['w2', 1, 3, 2, 1, WEATHER],
    ],
  );
});

await check('focus modes: add a mode, put an off-map pane on a cell, hide the page dots, and Save stores the mode (R81)', async () => {
  const card = page.locator('.focus-card');
  await card.getByPlaceholder('Work').fill('Deep Work');
  await card.getByPlaceholder('Work').press('Enter');
  await card.getByRole('button', { name: 'Add mode' }).click();
  await card.locator('.chips .chip', { hasText: 'Deep Work' }).waitFor();
  await card.locator('.field-row', { hasText: 'Widgets' }).locator('select').selectOption('1,0');
  await card.locator('.seg[aria-label="Page dots"]').getByRole('button', { name: 'Hide' }).click();
  await page.screenshot({ path: join(SHOTS, 'editor-focus.png'), fullPage: true });
  const current = await save();
  const focus = current.config.appData['https://appassets.androidplatform.net'].focus;
  assert.deepEqual(focus, { modes: [{ id: 'deep-work', name: 'Deep Work', panes: { aw: { x: 1, y: 0 } }, grids: {}, hideApps: [], pageDots: { shown: false, holdMs: 400 } }], automations: [] });
});

await check('focus rules: "Turn on when" makes a rule of a time window and a Wi-Fi name, and Save stores it (R82)', async () => {
  const card = page.locator('.focus-card');
  // Each edit shows before the next one: an edit builds on the form as it shows.
  const shows = text => card.locator('.focus-condition .field-label', { hasText: text }).waitFor();
  await card.locator('.seg[aria-label="Rule"]').getByRole('button', { name: 'Any of' }).click();
  await shows('09:00 to 17:00, Mon, Tue, Wed, Thu, Fri');
  const from = card.locator('.focus-condition[data-kind="time"] input').first();
  await from.fill('22:30');
  await from.press('Enter');
  await shows('22:30 to 17:00, Mon, Tue, Wed, Thu, Fri');
  await card.locator('.focus-days').getByRole('button', { name: 'Sat' }).click();
  await shows('22:30 to 17:00, Mon, Tue, Wed, Thu, Fri, Sat');
  await card.getByRole('button', { name: '+ Wi-Fi' }).click();
  await shows('On Wi-Fi Office');
  const ssid = card.locator('.focus-condition[data-kind="wifi"] input');
  await ssid.fill('Home net');
  await ssid.press('Enter');
  await shows('On Wi-Fi Home net');
  await page.screenshot({ path: join(SHOTS, 'editor-focus-rules.png'), fullPage: true });
  const current = await save();
  const mode = current.config.appData['https://appassets.androidplatform.net'].focus.modes[0];
  assert.deepEqual(mode.when, {
    match: 'any',
    conditions: [
      { kind: 'time', from: 22 * 60 + 30, to: 17 * 60, days: [1, 2, 3, 4, 5, 6] },
      { kind: 'wifi', ssid: 'Home net' },
    ],
  });
});

await check('automations: when headphones connect, turn on a focus mode; Save stores the Florb action; Go to a pane names the pane (R83, R84)', async () => {
  const card = page.locator('.focus-card');
  await card.getByPlaceholder('Headphones').fill('Music');
  await card.getByPlaceholder('Headphones').press('Enter');
  await card.getByRole('button', { name: 'Add automation' }).click();
  const automation = card.locator('.focus-automation[data-automation="music"]');
  await automation.waitFor();
  const field = name => automation.locator('.field-row').filter({ has: page.locator('.field-label').getByText(name, { exact: true }) }).locator('select');
  // "Go to a pane" names the pane, not its cell, so it follows a moved pane (README R84).
  await field('Action').selectOption('pane');
  await field('Pane').selectOption('drawer');
  await automation.locator('[data-then-address]').getByText('florb://action/pane?pane=drawer').waitFor();
  await field('Action').selectOption('focus');
  await field('Mode').selectOption('deep-work');
  await automation.locator('[data-then-address]').getByText('florb://action/focus?mode=deep-work').waitFor();
  await page.screenshot({ path: join(SHOTS, 'editor-automation.png'), fullPage: true });
  const current = await save();
  assert.deepEqual(current.config.appData['https://appassets.androidplatform.net'].focus.automations, [
    { id: 'music', name: 'Music', when: { match: 'all', conditions: [{ kind: 'headphones' }] }, then: 'florb://action/focus?mode=deep-work' },
  ]);
});

await check('a change from the phone shows at once, and the own save never shows as a change from elsewhere (RC22)', async () => {
  const facts = page.locator('.topbar .facts');
  const connection = (await facts.locator('span.muted.small').textContent()) ?? '';
  assert(connection.startsWith('live'), `The top bar says "${connection}", not live`);
  assert.equal(await page.getByRole('button', { name: 'Keep my edit' }).count(), 0);
  const current = (await call('GET', '/api/config')).body.current;
  const changed = { ...current.config, settings: { ...current.config.settings, hiddenApps: ['com.example.hidden'] } };
  const started = Date.now();
  assert.equal((await call('PUT', '/api/config', { baseRevision: current.revision, editedAt: Date.now(), client: 'phone', config: changed })).status, 200);
  // The old status poll took up to 4 s. A push takes a few ms; 1.5 s leaves room for a slow machine.
  await page.getByText(`The layout changed on the server: revision ${current.revision + 1}`).waitFor({ timeout: 1_500 });
  await facts.getByText(`r${current.revision + 1}`, { exact: true }).waitFor({ timeout: 500 });
  console.log(`     the change showed after ${Date.now() - started} ms`);
  await page.locator('.topbar').screenshot({ path: join(SHOTS, 'editor-live.png') });
});

await check('folder styles: the global style in the Grid tab, and a dynamic folder has the folder settings and its own style (R85)', async () => {
  await page.locator('[data-tip^="Home at 0, 0"]').click();
  await page.getByRole('tab', { name: 'Grid' }).click();
  await page.locator('.folder-style[data-level="all"] .seg[aria-label="Columns"]').getByRole('button', { name: '4' }).click();
  await page.getByRole('tab', { name: 'Tile' }).click();
  await page.locator('[data-tip^="Add the dynamic folder"]').first().click();
  const dynamic = page.locator('.folder-wrap[data-folder-kind="dynamic"]').first();
  await dynamic.locator('.dynamic-mark').waitFor();
  await dynamic.click();
  await page.getByText('Show as its first app', { exact: true }).click();
  await page.locator('.folder-style[data-level="one"] .seg[aria-label="Name"]').getByRole('button', { name: 'Hidden' }).click();
  await page.getByText('The rule sorts the apps, so this folder has no order of its own.', { exact: false }).waitFor();
  await page.screenshot({ path: join(SHOTS, 'editor-folder-style.png'), fullPage: true });
  const current = await save();
  const data = current.config.appData['https://appassets.androidplatform.net'];
  assert.deepEqual(data.grid.folderStyle, { columns: 4 });
  const saved = data['pane:home'].items.find(item => item.tile.kind === 'dynamic');
  assert.equal(saved?.tile.cover, true);
  assert.deepEqual(saved?.tile.style, { hideName: true });
});

const homeItems = config => config.appData['https://appassets.androidplatform.net']['pane:home'].items;
const HOME = '[data-tip^="Home at 0, 0"]';
const nameField = () => page.locator('.inspector label.field-row', { hasText: 'Name' }).locator('input').first();

await check('the draft survives the end of the sign-in, a reload and a closed tab (RC27)', async () => {
  await page.locator('[data-tip^="Riffle at"]').click();
  await nameField().fill('My Riffle');
  await nameField().press('Enter');
  signedOut = true;
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Your edits stay in this browser').waitFor();
  assert.equal(await nameField().inputValue(), 'My Riffle');
  assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), true);
  await page.screenshot({ path: join(SHOTS, 'editor-signed-out.png') });
  // The person signs in: Access sends the browser back to a new page.
  signedOut = false;
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await page.getByText('Your unsaved edits are back.').waitFor();
  await page.close({ runBeforeUnload: false });
  page = await openEditor();
  await page.locator('[data-tip^="My Riffle at"]').click();
  const current = await save();
  assert(current.config.panes.some(candidate => candidate.label === 'My Riffle'));
  await page.getByText('Saved', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('florb.editor.draft')), null);
});

await check('a sign-in in another tab ends "signed out" without a reload, and the page asks before it closes only when the draft is not stored', async () => {
  signedOut = true;
  await page.locator('[data-tip^="My Riffle at"]').click();
  await nameField().fill('Riffle');
  await nameField().press('Enter');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Your edits stay in this browser').waitFor();
  const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  assert.equal(await asks(), false);
  await page.evaluate(() => localStorage.clear());
  assert.equal(await asks(), true);
  signedOut = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Your edits stay in this browser').waitFor({ state: 'detached' });
  await save();
});

await check('a conflict while the tab was closed: both choices show, and Keep my edit saves the draft (RC14, RC27)', async () => {
  await page.locator('[data-tip^="Riffle at"]').click();
  await nameField().fill('Draft');
  await nameField().press('Enter');
  await page.close();
  const current = await stored();
  const theirs = { ...current.config, settings: { ...current.config.settings, hiddenApps: ['com.example.theirs'] } };
  assert.equal((await call('PUT', '/api/config', { baseRevision: current.revision, editedAt: Date.now(), client: 'phone', config: theirs })).status, 200);
  page = await openEditor();
  await page.getByText('The layout changed on the server while you edited').waitFor();
  await page.getByRole('button', { name: 'Keep my edit' }).click();
  const saved = await save();
  assert(saved.config.panes.some(candidate => candidate.label === 'Draft'));
  const history = (await call('GET', '/api/history')).body.history;
  assert.equal(history[0].revision, current.revision + 1);
});

await check('⌘S or Ctrl+S saves the text of the field that still has the focus', async () => {
  await page.locator('[data-tip^="Draft at"]').click();
  await nameField().fill('Riffle');
  const current = await save(() => nameField().press('Control+s'));
  assert(current.config.panes.some(candidate => candidate.label === 'Riffle'));
});

await check('the keyboard alone adds, moves, selects and removes a tile, and moves a pane', async () => {
  await page.locator(HOME).focus();
  await page.keyboard.press('Enter');
  await page.getByPlaceholder('Search apps').fill('kiwi');
  await page.getByRole('button', { name: 'Add Kiwi' }).focus();
  await page.keyboard.press('Enter');
  const tile = page.locator('.item[aria-label^="Kiwi, column"]');
  const label = async () => (await tile.getAttribute('aria-label')) ?? '';
  const [, col, row] = (await label()).match(/column (\d+), row (\d+)/).map(Number);
  await tile.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await label(), `Kiwi, column ${col + 1}, row ${row}`);
  await page.keyboard.press('Enter');
  await page.locator('.item.selected[aria-label^="Kiwi"]').waitFor();
  await page.keyboard.press('Delete');
  await tile.waitFor({ state: 'detached' });
  const riffle = page.locator('[data-tip^="Riffle at"]');
  const before = await riffle.getAttribute('data-tip');
  await riffle.focus();
  await page.keyboard.press('ArrowUp');
  assert.notEqual(await riffle.getAttribute('data-tip'), before);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.startsWith('Riffle')), true);
});

await check('a dialog keeps the focus and gives it back; Delete in it removes no tile', async () => {
  await page.locator(HOME).click();
  const tiles = page.locator('.screen .item');
  await tiles.first().focus();
  await page.keyboard.press('Enter');
  const count = await tiles.count();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('dialog[open]').getByText('Restore', { exact: true }).first().waitFor();
  await page.keyboard.press('Delete');
  for (let press = 0; press < 5; press++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement === document.body || document.activeElement.closest('dialog') !== null), true);
  }
  await page.screenshot({ path: join(SHOTS, 'editor-history.png') });
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.equal(await tiles.count(), count);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'History');
});

await check('a drag keeps the text that a field did not commit yet', async () => {
  const folder = page.locator('.folder-wrap[data-folder-kind="dynamic"]').first();
  await folder.click();
  await nameField().fill('Typed name');
  const box = await folder.boundingBox();
  assert(box !== null);
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y + 200, { steps: 6 });
  await page.mouse.up();
  const current = await save();
  assert(homeItems(current.config).some(item => item.tile.name === 'Typed name'), JSON.stringify(homeItems(current.config).map(item => item.tile.name)));
});

await check('a wide map never pushes the phone out of view, at any width; nothing scrolls the page sideways', async () => {
  const current = await stored();
  const wide = { ...current.config, panes: [...current.config.panes, ...[4, 5, 6, 7, 8].map(x => ({ ...current.config.panes.find(candidate => candidate.id === 'second'), id: `wide${x}`, at: { x, y: 0 } }))] };
  assert.equal((await call('PUT', '/api/config', { baseRevision: current.revision, editedAt: Date.now(), client: 'phone', config: wide })).status, 200);
  await page.locator('[data-tip^="Apps at 8, 0"]').waitFor();
  await page.locator(HOME).click();
  for (const [width, height] of [[1440, 900], [1280, 800], [1101, 800], [1000, 1000], [800, 1100], [600, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(50);
    const found = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth, phone: document.querySelector('.phone').getBoundingClientRect().toJSON(), home: document.querySelector('.map-cell.home').getBoundingClientRect().toJSON() }));
    assert(found.overflow <= 0, `${width}: the page is ${found.overflow} px too wide`);
    assert(found.phone.left >= 0 && found.phone.right <= width, `${width}: the phone goes from ${found.phone.left} to ${found.phone.right}`);
    assert(width <= 760 || found.phone.top < 260, `${width}: the phone starts at ${found.phone.top}`);
    await page.screenshot({ path: join(SHOTS, `editor-${width}.png`) });
  }
  await page.setViewportSize({ width: 1400, height: 1000 });
});

await check('edits keep fields that this version does not know: the pane, a widget tile, a focus mode and the app list', async () => {
  const ORIGIN = 'https://appassets.androidplatform.net';
  const current = await stored();
  const data = current.config.appData[ORIGIN];
  const items = [...data['pane:home'].items.filter(item => item.tile.kind !== 'widget'), { id: 'newer-widget', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'widget', newer: 1, widget: { html: 'x', hosts: [] } } }];
  const [mode] = data.focus.modes;
  const newer = {
    ...data,
    'pane:home': { ...data['pane:home'], newer: 2, items },
    drawer: { ...data.drawer, newer: 3 },
    focus: { ...data.focus, modes: [{ ...mode, grids: { home: { hide: [], swap: {}, newer: 4 } } }] },
  };
  assert.equal((await call('PUT', '/api/config', { baseRevision: current.revision, editedAt: Date.now(), client: 'phone', config: { ...current.config, appData: { ...current.config.appData, [ORIGIN]: newer } } })).status, 200);
  await page.getByText(`r${current.revision + 1}`, { exact: true }).waitFor();
  await page.locator(HOME).click();
  await page.locator('.item[aria-label^="Widget"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('textarea').first().fill('y');
  await page.locator('textarea').first().blur();
  const chip = page.locator('.focus-card .chips .chip', { hasText: mode.name });
  if ((await chip.getAttribute('aria-selected')) !== 'true') {
    await chip.click();
  }
  await page.locator('.focus-mode label.field-row', { hasText: 'Widget' }).last().locator('select').selectOption('hide');
  await page.locator('[data-tip^="App list at"]').click();
  await page.getByRole('button', { name: 'More App list columns' }).click();
  const saved = (await save()).config.appData[ORIGIN];
  assert.equal(saved['pane:home'].newer, 2);
  assert.deepEqual(saved['pane:home'].items.find(item => item.id === 'newer-widget').tile, { kind: 'widget', newer: 1, widget: { html: 'y', hosts: [] } });
  assert.deepEqual(saved.focus.modes[0].grids.home, { hide: ['newer-widget'], swap: {}, newer: 4 });
  assert.equal(saved.drawer.newer, 3);
});

await check('a save without a network says so once, and the draft stays', async () => {
  await context.setOffline(true);
  await page.locator('[data-tip^="Riffle at"]').click();
  await nameField().fill('Offline');
  await nameField().press('Enter');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('The sync server does not answer.').waitFor();
  assert.equal(await page.locator('.notice.error').count(), 1);
  await context.setOffline(false);
  assert((await save()).config.panes.some(candidate => candidate.label === 'Offline'));
});

await check('no page error in all of this', async () => assert.deepEqual(pageErrors, []));

await browser.close();
server.close();
console.log(`Screenshots: ${SHOTS}`);
if (failures.length > 0) {
  console.log(`${failures.length} editor check(s) failed`);
  process.exit(1);
}
