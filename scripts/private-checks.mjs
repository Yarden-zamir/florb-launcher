#!/usr/bin/env node
// Browser check of README R90: an app of the unlocked private space shows in the app list and search only, and no page
// stores it or sends it anywhere but to open it or to manage it. It drives the built pages with a private app, keeps
// every message to the phone, and searches the messages, the browser storage and the page for the app.
//   npm run build:web && node scripts/private-checks.mjs
import { strict as assert } from 'node:assert';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dist = join(dirname(fileURLToPath(import.meta.url)), '../web/launcher/dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
  const file = join(dist, path.slice('/launcher/'.length));
  if (path.startsWith('/private/')) {
    // No answer: the image hangs, so the icon check of the page writes a diagnostic line about it.
    return;
  }
  if (!path.startsWith('/launcher/') || !file.startsWith(dist) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const KEY = 'com.secret.12';
const LABEL = 'Hush';
const tells = text => /secret|hush/i.test(text);
/** The requests that may name the app: they open it or show Android's own screens for it, and the phone stores none. */
const ALLOWED = new Set(['launch', 'shortcuts', 'appInfo', 'uninstall']);

const icon = `${origin}/private/app/${KEY}-1a2b.png`;
const app = (packageName, label) => ({ packageName, label, icon: '', ownIcon: '', hidden: false });
const STATE = {
  protocol: 1,
  panes: [{ id: 'home', label: 'Apps', x: 0, y: 0, sameOrigin: true, kind: 'grid' }],
  offMap: [],
  apps: [app('com.a', 'Alpha'), app('com.b', 'Beta')],
  profiles: [{ id: 12, kind: 'private', paused: false }],
  privateApps: [{ packageName: KEY, label: LABEL, icon, ownIcon: icon, hidden: false, private: true }],
  // A dynamic folder of every app: the private app must not come into it.
  data: { 'pane:home': { items: [{ id: 'd', col: 0, row: 0, w: 3, h: 3, tile: { kind: 'dynamic', name: 'All', overflow: 'preview', rule: { match: 'all', conditions: [], exclude: [], pinned: [], hidden: true, sort: { by: 'name' }, limit: 20 } } }] } },
  insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
  visible: true,
  theme: { lightWallpaper: false, palette: null },
  recents: { access: true, apps: [], usage: {} },
  notifications: { access: true, counts: {} },
  access: { contacts: false, calendar: false, location: false },
  glance: {},
  focus: { mode: null, allowAppsUntil: null, byHand: false, missing: [] },
};

const browser = await chromium.launch();

async function check(name, file, run) {
  const context = await browser.newContext({ viewport: { width: 400, height: 800 }, hasTouch: true });
  await context.addInitScript(first => {
    window.__florbInit = first;
    window.__sent = [];
    const port = {
      onmessage: null,
      postMessage(text) {
        const message = JSON.parse(text);
        window.__sent.push(message);
        const value = message.type === 'hello' ? first : message.type === 'shortcuts' || message.type === 'allShortcuts' ? [] : null;
        setTimeout(() => port.onmessage?.({ data: JSON.stringify({ type: 'reply', id: message.id, ok: true, value }) }), 0);
      },
    };
    window.florb = port;
    window.__emit = event => port.onmessage?.({ data: JSON.stringify(event) });
  }, { ...STATE, paneId: file === 'grid' ? 'home' : file });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/launcher/${file}.html`, { waitUntil: 'domcontentloaded' });
  const sent = () => page.evaluate(() => window.__sent);
  const hold = async (locator, move = false) => {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    if (move) {
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 60, { steps: 6 });
    }
    await page.mouse.up();
    await page.waitForTimeout(400);
  };
  await run({ page, sent, hold });
  for (const message of await sent()) {
    assert(!tells(JSON.stringify(message)) || ALLOWED.has(message.type), `${name} sent the private app: ${JSON.stringify(message)}`);
  }
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  assert(!tells(stored), `${name} stored the private app: ${stored}`);
  // The space locks: nothing on the page tells of it.
  await page.evaluate(() => window.__emit({ type: 'profiles', profiles: [{ id: 12, kind: 'private', paused: true }], privateApps: [] }));
  await page.waitForTimeout(100);
  assert(!tells(await page.evaluate(() => document.documentElement.outerHTML)), `${name} shows the private app after the lock`);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(`ok: ${name}`);
}

const MENU = ['App info', 'Uninstall'];
const menuOf = async page => (await page.locator('.menu').innerText()).split('\n').map(line => line.trim()).filter(line => line !== '' && line !== LABEL);

try {
  await Promise.all([
    check('the app list: open, menu, drag, icon check; no known entry, no tile, no diagnostic name (R90)', 'drawer', async ({ page, sent, hold }) => {
      const slot = page.locator(`.drawer-slot[aria-label="${LABEL}"]`);
      await slot.waitFor();
      assert.equal(await slot.locator('.new-dot').count(), 0);
      assert((await sent()).some(message => message.type === 'setData' && message.key === 'known'), 'the page stored no known list');
      await hold(slot);
      assert.deepEqual(await menuOf(page), MENU);
      await page.evaluate(() => window.__emit({ type: 'back' }));
      await hold(slot, true);
      await page.evaluate(() => window.__emit({ type: 'back' }));
      await slot.click();
      assert((await sent()).some(message => message.type === 'launch' && message.packageName === 'com.secret.12'), 'the app did not open');
      await page.waitForFunction(() => window.__sent.some(message => message.type === 'diagnostic'), undefined, { timeout: 10_000 });
    }),
    check('the app list: a lock closes the open menu of a private app (R90)', 'drawer', async ({ page, hold }) => {
      await hold(page.locator(`.drawer-slot[aria-label="${LABEL}"]`));
      await page.locator('.menu').waitFor();
      await page.evaluate(() => window.__emit({ type: 'profiles', profiles: [{ id: 12, kind: 'private', paused: true }], privateApps: [] }));
      await page.locator('.menu').waitFor({ state: 'detached' });
    }),
    // The typed text goes to every search provider, so the query here is not the whole name.
    check('search: found, opened, not recorded, no Add to Home (R90, R45)', 'search', async ({ page, sent, hold }) => {
      await page.locator('input').first().fill('hu');
      const row = page.locator('.search-row', { hasText: LABEL }).first();
      await row.waitFor();
      assert(!((await row.getAttribute('data-florb-swipe')) ?? '').includes('left'), 'the swipe adds it to Home');
      await hold(row);
      assert.deepEqual(await menuOf(page), MENU);
      await page.evaluate(() => window.__emit({ type: 'back' }));
      // Back can clear the query too.
      await page.locator('input').first().fill('hu');
      await row.click();
      assert((await sent()).some(message => message.type === 'launch'), 'the app did not open');
      // The control: a normal app is recorded.
      await page.locator('input').first().fill('alpha');
      await page.locator('.search-row', { hasText: 'Alpha' }).first().click();
      assert((await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('com.a'), 'search recorded nothing at all');
      await page.locator('input').first().fill('');
    }),
    check('the app grid: not in a dynamic folder of every app (R90, R70)', 'grid', async ({ page }) => {
      await page.locator('[aria-label="Alpha"], .item').first().waitFor();
      assert(!tells(await page.evaluate(() => document.documentElement.outerHTML)), 'the grid shows the private app');
    }),
  ]);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
