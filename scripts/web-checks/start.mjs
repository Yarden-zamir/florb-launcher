/** The start of a page: the bridge, the first state, icons. */
import { strict as assert } from 'node:assert';
import { origin, HOME, check, newPage, openPage, phoneApp, phoneState, openPhone, DOT_PNG, GRID } from './lib.mjs';

check('half a bridge: the page reloads at most 3 times, then names the missing part', async () => {
  const { page, context, errors } = await newPage();
  // Only `window.florb`, as the gap of LauncherBridge.kt (`ReplacedScript`) gave it.
  await context.addInitScript(() => {
    window.florb = { postMessage() {}, onmessage: null };
  });
  let loads = 0;
  page.on('request', request => {
    if (request.url().includes('grid.html')) loads++;
  });
  await page.goto(`${origin}/launcher/grid.html#pane=home`);
  await page.waitForFunction(() => sessionStorage.getItem('florb.halfBridgeReloads') === '3');
  await page.waitForTimeout(300);
  assert.equal(loads, 4, `loads: ${loads}`);
  assert(errors.at(-1)?.includes('no window.__florbInit'), errors.join(' | '));
  await context.close();
});

check('a shortcut tile without the Home role: each tap asks once, one notice with the Home app button (R63)', async () => {
  const tile = { kind: 'shortcut', packageName: 'sample.contacts', shortcutId: '3589i7f.3789r1260', label: 'Ayelet Amir' };
  const { page, context, errors } = await openPage(HOME, { grid: GRID, 'pane:home': { items: [{ id: 's1', col: 0, row: 0, w: 1, h: 1, tile }] } });
  const asked = [];
  page.on('console', message => message.text().includes('startShortcut') && asked.push(message.text()));
  const item = page.locator('.item').first();
  for (let tap = 0; tap < 3; tap++) {
    await item.click();
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(100);
  assert.equal(asked.length, 3, `startShortcut requests: ${asked.length}`);
  const notices = page.locator('.notice');
  assert.equal(await notices.count(), 1, `notices: ${await notices.allTextContents()}`);
  assert.match(await notices.first().textContent(), /not your default Home app.*The app opened instead/);
  assert.equal(await notices.first().getByText('Home app', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

check('app icons: a missing file loads again once, a broken one falls back to the own icon, then a letter; a slow one gets a tile; a new app list tries again; an app not in the list is an empty dashed box (R86)', async () => {
  const app = (name, icon, ownIcon) => ({ packageName: `sample.${name.toLowerCase()}`, label: name, icon: `${origin}${icon}`, ownIcon: `${origin}${ownIcon}`, hidden: false });
  const apps = [
    app('Again', '/icons/pack/again.png', '/icons/app/own.png'),
    app('Missing', '/icons/pack/missing.png', '/icons/app/own.png'),
    app('Broken', '/icons/pack/broken.png', '/icons/app/empty.png'),
    app('Slow', '/icons/pack/slow.png', '/icons/app/own.png'),
  ];
  // A tile of an app that the list does not have: a disabled app, or one that is gone (README R86).
  const items = [...apps, { packageName: 'sample.gone' }].map((entry, index) => ({ id: `a${index}`, col: index, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: entry.packageName } }));
  const state = phoneState({ apps, data: { grid: GRID, 'pane:home': { items } } });
  const reads = {};
  let openSlow = () => undefined;
  const slowGate = new Promise(resolve => (openSlow = resolve));
  const beforeLoad = ({ context: window }) => window.route(`${origin}/icons/**`, async route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').pop();
    reads[name] = [...(reads[name] ?? []), url.search];
    if ((name === 'again.png' && url.search === '') || name === 'missing.png') {
      return route.fulfill({ status: 404, body: '' });
    }
    if (name === 'broken.png') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: 'not a png' });
    }
    if (name === 'empty.png') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: '' });
    }
    if (name === 'slow.png') {
      await slowGate;
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG });
  });
  const { page, context, errors, send } = await openPhone(HOME, state, {
    beforeLoad,
    // Late, after the first files failed: an equal app list in the answer must not read them again.
    replyAfter: 300,
  });
  try {
    await page.waitForFunction(() => document.querySelectorAll('.item').length === 5).catch(problem => {
      throw new Error(`${problem.message}; page errors: ${errors.join('; ')}`);
    });
    const shown = label =>
      page.locator(`[aria-label="${label}"]`).first().evaluate(element => {
        const image = element.querySelector('img.icon');
        const letter = element.querySelector('.icon-letter');
        return image === null
          ? { letter: letter?.textContent ?? null }
          : { src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, pending: image.classList.contains('pending'), background: getComputedStyle(image).backgroundColor };
      });
    // A slow file: nothing for the first 400 ms (no flash), then a tile.
    assert.equal((await shown('Slow')).background, 'rgba(0, 0, 0, 0)');
    await page.waitForTimeout(700);
    assert.notEqual((await shown('Slow')).background, 'rgba(0, 0, 0, 0)', 'a slow icon shows nothing');
    openSlow();
    await page.waitForFunction(() => [...document.querySelectorAll('img.icon')].every(image => image.complete));
    await page.waitForTimeout(100);
    const again = await shown('Again');
    assert(again.src.endsWith('/icons/pack/again.png?retry=1') && again.loaded, `again: ${JSON.stringify(again)}`);
    const missing = await shown('Missing');
    assert(missing.src.endsWith('/icons/app/own.png') && missing.loaded, `missing: ${JSON.stringify(missing)}`);
    assert.deepEqual(reads['missing.png'], ['', '?retry=1']);
    assert.deepEqual(await shown('Broken'), { letter: 'B' });
    const gone = await page.locator('[aria-label="sample.gone"]').first().evaluate(element => {
      const box = element.querySelector('.icon-missing');
      return box === null ? null : { text: box.textContent, border: getComputedStyle(box).borderStyle };
    });
    assert.deepEqual(gone, { text: '', border: 'dashed' });
    assert(!(await page.locator('.icon-letter').allTextContents()).includes('?'), 'a tile shows "?"');
    const slow = await shown('Slow');
    assert(slow.loaded && !slow.pending && slow.background === 'rgba(0, 0, 0, 0)', `slow: ${JSON.stringify(slow)}`);
    // The phone sends the list again (for example after it wrote the files): the failed files load again.
    const before = reads['broken.png'].length;
    await send({ type: 'apps', apps });
    await page.waitForTimeout(300);
    assert(reads['broken.png'].length > before, 'a new app list did not read the failed file again');
    assert.deepEqual(errors, []);
  } finally {
    openSlow();
    await context.close();
  }
});

check('the answer to hello wins over the start state, also when it comes before the page subscribed (R86)', async () => {
  // The phone changed the layout while the page loaded (a tile of an uninstalled app left): the start script has the
  // old layout, the answer to hello the new one.
  const tile = name => ({ id: name, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: `sample.${name}` } });
  const base = { visible: false, apps: [phoneApp('old'), phoneApp('new')] };
  const { page, context, errors } = await openPhone(HOME, phoneState({ ...base, data: { grid: GRID, 'pane:home': { items: [tile('old')] } } }), {
    hello: phoneState({ ...base, data: { grid: GRID, 'pane:home': { items: [tile('new')] } } }),
  });
  try {
    await page.waitForTimeout(800);
    assert.deepEqual(await page.locator('.item [aria-label]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['New']);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
