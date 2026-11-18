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
const context = () => ({ identity: { name: 'checks' }, now: Date.now(), newId: () => crypto.randomUUID(), fetch, live: liveOf(live.state, Date.now()) });
/** A call of the phone: a write here reaches the open editor through its live socket. */
const call = async (method, path, body) => {
  const request = new Request(`http://editor.test${path}`, { method, headers: { 'content-type': 'application/json', 'x-florb-client': 'phone' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handleApi(storage, request, context());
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

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const url = new URL(req.url ?? '/', 'http://editor.test');
  if (url.pathname.startsWith('/api/')) {
    const request = new Request(url, { method: req.method, headers: { 'content-type': 'application/json', 'x-florb-client': String(req.headers['x-florb-client'] ?? '') }, body: chunks.length > 0 ? Buffer.concat(chunks) : undefined });
    const response = await handleApi(storage, request, context());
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

const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
// The fonts come from Google; the checks run without the network.
await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
await page.goto(`http://127.0.0.1:${address.port}/editor/`);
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
  await page.getByRole('button', { name: 'Save' }).click();
  let current = (await call('GET', '/api/config')).body.current;
  for (let tries = 0; current.revision < 2 && tries < 50; tries++) {
    await page.waitForTimeout(100);
    current = (await call('GET', '/api/config')).body.current;
  }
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
  await card.locator('.focus-chips .chip', { hasText: 'Deep Work' }).waitFor();
  await card.locator('.field-row', { hasText: 'Widgets' }).locator('select').selectOption('1,0');
  await card.locator('.seg[aria-label="Page dots"]').getByRole('button', { name: 'Hide' }).click();
  await page.screenshot({ path: join(SHOTS, 'editor-focus.png'), fullPage: true });
  const before = (await call('GET', '/api/config')).body.current.revision;
  await page.getByRole('button', { name: 'Save' }).click();
  let current = (await call('GET', '/api/config')).body.current;
  for (let tries = 0; current.revision === before && tries < 50; tries++) {
    await page.waitForTimeout(100);
    current = (await call('GET', '/api/config')).body.current;
  }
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
  const before = (await call('GET', '/api/config')).body.current.revision;
  await page.getByRole('button', { name: 'Save' }).click();
  let current = (await call('GET', '/api/config')).body.current;
  for (let tries = 0; current.revision === before && tries < 50; tries++) {
    await page.waitForTimeout(100);
    current = (await call('GET', '/api/config')).body.current;
  }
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
  await automation.locator('select[data-then]').selectOption('pane');
  await field('Pane').selectOption('drawer');
  await automation.locator('[data-then-address]').getByText('florb://action/pane?pane=drawer').waitFor();
  await automation.locator('select[data-then]').selectOption('focus');
  await field('Mode').selectOption('deep-work');
  await automation.locator('[data-then-address]').getByText('florb://action/focus?mode=deep-work').waitFor();
  await page.screenshot({ path: join(SHOTS, 'editor-automation.png'), fullPage: true });
  const before = (await call('GET', '/api/config')).body.current.revision;
  await page.getByRole('button', { name: 'Save' }).click();
  let current = (await call('GET', '/api/config')).body.current;
  for (let tries = 0; current.revision === before && tries < 50; tries++) {
    await page.waitForTimeout(100);
    current = (await call('GET', '/api/config')).body.current;
  }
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
  const before = (await call('GET', '/api/config')).body.current.revision;
  await page.getByRole('button', { name: 'Save' }).click();
  let current = (await call('GET', '/api/config')).body.current;
  for (let tries = 0; current.revision === before && tries < 50; tries++) {
    await page.waitForTimeout(100);
    current = (await call('GET', '/api/config')).body.current;
  }
  const data = current.config.appData['https://appassets.androidplatform.net'];
  assert.deepEqual(data.grid.folderStyle, { columns: 4 });
  const saved = data['pane:home'].items.find(item => item.tile.kind === 'dynamic');
  assert.equal(saved?.tile.cover, true);
  assert.deepEqual(saved?.tile.style, { hideName: true });
});

await browser.close();
server.close();
console.log(`Screenshots: ${SHOTS}`);
if (failures.length > 0) {
  console.log(`${failures.length} editor check(s) failed`);
  process.exit(1);
}
