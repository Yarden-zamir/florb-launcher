/** The sections of the app list: work apps, cloned apps and the private space (README R90). */
import { strict as assert } from 'node:assert';
import { check, openPhone, phoneApp, phoneState, SHOTS } from './lib.mjs';

const apps = ['maps', 'camera', 'maps.10', 'chrome.10'].map(name => phoneApp(name, { label: { maps: 'Maps', camera: 'Camera', chrome: 'Chrome' }[name.split('.')[0]] }));
const work = { id: 10, kind: 'work', paused: false };
const space = { id: 12, kind: 'private', paused: false };
const bank = phoneApp('bank.12', { label: 'Bank', private: true });
const openList = (change, options) => openPhone('drawer.html', phoneState({ paneId: 'drawer', apps, data: { known: apps.map(app => app.packageName) }, ...change }), options);

/** The list as the person reads it: headers with their button, and app names, from top to bottom. */
const read = page =>
  page.locator('.drawer-grid > *').evaluateAll(rows =>
    rows.map(row => (row.classList.contains('drawer-profile') ? `[${[...row.children].map(part => part.textContent).join(' | ')}]` : row.getAttribute('aria-label'))),
  );
const PERSONAL = ['Camera', 'Maps'];

check('the app list: personal apps, then Work, then the private space, each once and in its place; no header without a profile (R90)', async () => {
  const { page, context, errors, send } = await openList({ apps: apps.slice(0, 2), profiles: [], privateApps: [] });
  await page.locator('.drawer-slot').first().waitFor();
  assert.deepEqual(await read(page), PERSONAL);
  await send({ type: 'apps', apps });
  await send({ type: 'profiles', profiles: [space, work], privateApps: [bank] });
  await page.locator('.drawer-profile').nth(1).waitFor();
  assert.deepEqual(await read(page), [...PERSONAL, '[Work | Pause]', 'Chrome', 'Maps', '[Private space | Lock]', 'Bank']);
  await page.screenshot({ path: `${SHOTS}/profiles.png` });
  // A header starts its own line, over all columns.
  const [header, slot] = [await page.locator('.drawer-profile').first().boundingBox(), await page.locator('.drawer-slot').nth(2).boundingBox()];
  assert(header.width > 370 && slot.y >= header.y + header.height, JSON.stringify([header, slot]));
  assert.deepEqual(errors, []);
  await context.close();
});

check('the app list: Pause and Lock ask the phone once, and the header follows the phone (R90)', async () => {
  const { page, context, errors, send, requests } = await openList({ profiles: [work, space], privateApps: [bank] }, { answers: { pauseProfile: true } });
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Pause Work').click();
  await button('Pause Work').click();
  assert.deepEqual((await requests('pauseProfile')).map(({ profile, paused }) => ({ profile, paused })), [{ profile: 10, paused: true }]);
  assert.equal(await button('Pause Work').getAttribute('aria-busy'), 'true');
  await send({ type: 'profiles', profiles: [{ ...work, paused: true }, space], privateApps: [bank] });
  await button('Resume Work').waitFor();
  assert.equal(await button('Resume Work').getAttribute('aria-busy'), 'false');
  // The paused apps stay in their place.
  assert.deepEqual(await read(page), [...PERSONAL, '[Work | Paused | Resume]', 'Chrome', 'Maps', '[Private space | Lock]', 'Bank']);
  await button('Lock Private space').click();
  await send({ type: 'profiles', profiles: [{ ...work, paused: true }, { ...space, paused: true }], privateApps: [] });
  await button('Unlock Private space').waitFor();
  assert.deepEqual((await read(page)).slice(-1), ['[Private space | Unlock]']);
  await button('Unlock Private space').click();
  assert.deepEqual((await requests('pauseProfile')).at(-1).paused, false);
  // The person hides the space while it is locked: Android names it no more.
  await send({ type: 'profiles', profiles: [{ ...work, paused: true }], privateApps: [] });
  await button('Unlock Private space').waitFor({ state: 'detached' });
  assert(!(await page.locator('body').innerText()).includes('Private'));
  assert.deepEqual(errors, []);
  await context.close();
});

check('the app list: when Android asks for the screen lock first, the button stays ready (R90)', async () => {
  const { page, context, requests } = await openList({ profiles: [{ ...space, paused: true }], privateApps: [] }, { answers: { pauseProfile: false } });
  const unlock = page.getByRole('button', { name: 'Unlock Private space' });
  await unlock.click();
  await page.waitForFunction(() => document.querySelector('.drawer-profile .chip')?.getAttribute('aria-busy') === 'false');
  await unlock.click();
  assert.equal((await requests('pauseProfile')).length, 2);
  await context.close();
});

check('the app list: a search finds the apps of every profile in one list without headers (R90)', async () => {
  const { page, context, errors } = await openList({ profiles: [work, space], privateApps: [bank] });
  await page.locator('.drawer-slot').first().waitFor();
  await page.locator('.search').fill('ma');
  assert.deepEqual(await read(page), ['Maps', 'Maps']);
  await page.locator('.search').fill('bank');
  assert.deepEqual(await read(page), ['Bank']);
  await page.locator('.search').fill('');
  assert.equal(await page.locator('.drawer-profile').count(), 2);
  assert.deepEqual(errors, []);
  await context.close();
});
