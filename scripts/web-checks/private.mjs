/**
 * README R90: an app of the unlocked private space shows in the app list and search only, and no page stores it or sends
 * it anywhere but to open it or to manage it.
 */
import { strict as assert } from 'node:assert';
import { centreOf, check, openPhone, origin, phoneApp, phoneState } from './lib.mjs';

const KEY = 'com.secret.12';
const LABEL = 'Hush';
const tells = text => /secret|hush/i.test(text);
/** The requests that may name the app: they open it or show Android's own screens for it, and the phone stores none. */
const ALLOWED = new Set(['launch', 'shortcuts', 'appInfo', 'uninstall']);

/** No answer: the image hangs, so the icon check of the page writes a diagnostic line about it. */
const icon = `${origin}/private/app/${KEY}-1a2b.png`;
const STATE = {
  apps: [phoneApp('a', { packageName: 'com.a', label: 'Alpha' }), phoneApp('b', { packageName: 'com.b', label: 'Beta' })],
  profiles: [{ id: 12, kind: 'private', paused: false }],
  privateApps: [{ packageName: KEY, label: LABEL, icon, ownIcon: icon, hidden: false, private: true }],
  // A dynamic folder of every app: the private app must not come into it.
  data: { 'pane:home': { items: [{ id: 'd', col: 0, row: 0, w: 3, h: 3, tile: { kind: 'dynamic', name: 'All', overflow: 'preview', rule: { match: 'all', conditions: [], exclude: [], pinned: [], hidden: true, sort: { by: 'name' }, limit: 20 } } }] } },
};

const LOCKED = { type: 'profiles', profiles: [{ id: 12, kind: 'private', paused: true }], privateApps: [] };

/** Runs the check on the page `file`, then searches its messages, its storage and, after a lock, the page for the app. */
function privateCheck(name, file, run) {
  check(name, async () => {
    const session = await openPhone(`${file}.html`, phoneState({ ...STATE, paneId: file === 'grid' ? 'home' : file }), {
      answers: { shortcuts: [], allShortcuts: [] },
      beforeLoad: ({ context }) => context.route(`${origin}/private/**`, () => undefined),
    });
    const { page, send, requests } = session;
    const hold = async (locator, move = false) => {
      const { x, y } = await centreOf(locator);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.waitForTimeout(700);
      if (move) {
        await page.mouse.move(x + 40, y + 60, { steps: 6 });
      }
      await page.mouse.up();
      await page.waitForTimeout(400);
    };
    await run({ ...session, hold });
    for (const message of await requests()) {
      assert(!tells(JSON.stringify(message)) || ALLOWED.has(message.type), `sent the private app: ${JSON.stringify(message)}`);
    }
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert(!tells(stored), `stored the private app: ${stored}`);
    await send(LOCKED);
    await page.waitForTimeout(100);
    assert(!tells(await page.evaluate(() => document.documentElement.outerHTML)), 'the page shows the private app after the lock');
  });
}

const MENU = ['App info', 'Uninstall'];
const menuOf = async page => (await page.locator('.menu').innerText()).split('\n').map(line => line.trim()).filter(line => line !== '' && line !== LABEL);

privateCheck('the app list: open, menu, drag, icon check; no known entry, no tile, no diagnostic name (R90)', 'drawer', async ({ page, send, requests, hold }) => {
  const slot = page.locator(`.drawer-slot[aria-label="${LABEL}"]`);
  await slot.waitFor();
  assert.equal(await slot.locator('.new-dot').count(), 0);
  assert((await requests()).some(message => message.type === 'setData' && message.key === 'known'), 'the page stored no known list');
  await hold(slot);
  assert.deepEqual(await menuOf(page), MENU);
  await send({ type: 'back' });
  await hold(slot, true);
  await send({ type: 'back' });
  await slot.click();
  assert((await requests()).some(message => message.type === 'launch' && message.packageName === 'com.secret.12'), 'the app did not open');
  await page.waitForFunction(() => window.__requests.some(message => message.type === 'diagnostic'), undefined, { timeout: 10_000 });
});

privateCheck('the app list: a lock closes the open menu of a private app (R90)', 'drawer', async ({ page, send, hold }) => {
  await hold(page.locator(`.drawer-slot[aria-label="${LABEL}"]`));
  await page.locator('.menu').waitFor();
  await send({ type: 'profiles', profiles: [{ id: 12, kind: 'private', paused: true }], privateApps: [] });
  await page.locator('.menu').waitFor({ state: 'detached' });
});

// The typed text goes to every search provider, so the query here is not the whole name.
privateCheck('search: found, opened, not recorded, no Add to Home (R90, R45)', 'search', async ({ page, send, requests, hold }) => {
  await page.locator('input').first().fill('hu');
  const row = page.locator('.search-row', { hasText: LABEL }).first();
  await row.waitFor();
  assert(!((await row.getAttribute('data-florb-swipe')) ?? '').includes('left'), 'the swipe adds it to Home');
  await hold(row);
  assert.deepEqual(await menuOf(page), MENU);
  await send({ type: 'back' });
  // Back can clear the query too.
  await page.locator('input').first().fill('hu');
  await row.click();
  assert((await requests()).some(message => message.type === 'launch'), 'the app did not open');
  // The control: a normal app is recorded.
  await page.locator('input').first().fill('alpha');
  await page.locator('.search-row', { hasText: 'Alpha' }).first().click();
  assert((await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('com.a'), 'search recorded nothing at all');
  await page.locator('input').first().fill('');
});

privateCheck('the app grid: not in a dynamic folder of every app (R90, R70)', 'grid', async ({ page }) => {
  await page.locator('[aria-label="Alpha"], .item').first().waitFor();
  assert(!tells(await page.evaluate(() => document.documentElement.outerHTML)), 'the grid shows the private app');
});
