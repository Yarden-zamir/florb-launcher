/** Search: rows, recent results, chips, swipes, Add to Home. */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { SHOTS, origin, check, newPage, fillStorage, DOT_PNG, GRID, appItem, stored, longPress } from './lib.mjs';

// --- Search: recent results (R45), row icons (R46), Add to Home (R47) ------------------------------------------

const SAMPLE_RECENTS = [
  { kind: 'web', query: 'pizza' },
  { kind: 'contact', key: 'sample-dana', name: 'Dana Levi' },
  { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'New incognito tab' },
  { kind: 'app', packageName: 'sample.camera' },
  { kind: 'provider', paneId: 'groceries', providerName: 'Groceries', item: { id: 'milk', title: 'Milk' } },
];

/**
 * The search pane with this stored data and these recent results. The phone's private images answer with `DOT_PNG`.
 * `viewport`: the pane's size, for example a portal (R68). `hasTouch`: touch input, like the phone.
 */
async function openSearch(data, recents, options = {}) {
  const session = await newPage(options);
  const { page, context } = session;
  await fillStorage(context, { 'florb.launcher.data': data, 'florb.search.recents': recents });
  const asked = [];
  await context.route('https://appassets.androidplatform.net/private/**', route => {
    asked.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 200, contentType: 'image/png', body: DOT_PNG });
  });
  const requests = [];
  page.on('console', message => message.text().startsWith('florb (browser):') && requests.push(message.text()));
  await page.goto(`${origin}/launcher/search.html#pane=search`);
  return { ...session, asked, requests };
}

const rowTitles = page => page.locator('.search-row .search-title').allTextContents();
const rowBoxes = page => page.locator('.search-row').evaluateAll(rows => rows.map(row => [row.getBoundingClientRect().top, row.getBoundingClientRect().height, row.querySelector('.search-icon')?.getBoundingClientRect().width ?? 0, row.querySelector('.search-icon')?.getBoundingClientRect().height ?? 0]));

check('search with an empty query shows the recent results with their icons; a typed query moves no row (R45, R46)', async () => {
  const { page, context, errors, asked } = await openSearch({ grid: GRID }, SAMPLE_RECENTS);
  await page.locator('.search-row').first().waitFor();
  // The icon boxes in the first frame that has rows, before any image loads.
  const first = await rowBoxes(page);
  assert(first.every(([, height, width, iconHeight]) => height === 56 && width === 36 && iconHeight === 36), `icon boxes: ${JSON.stringify(first)}`);
  assert.deepEqual(await rowTitles(page), ['pizza', 'Dana Levi', 'New incognito tab', 'Camera', 'Milk']);
  await page.waitForFunction(() => [...document.querySelectorAll('.search-row img.icon')].every(image => image.complete));
  assert.equal(await page.locator('.search-row', { hasText: 'New incognito tab' }).locator('.shortcut-badge').count(), 1, 'no app badge on the shortcut icon');
  assert(asked.includes('/private/shortcut/sample.chrome/incognito') && asked.includes('/private/contact/sample-dana'), `private images: ${asked}`);
  await page.screenshot({ path: join(SHOTS, 'search-recents.png') });
  const [top] = await rowBoxes(page);
  await page.locator('input.search').fill('c');
  await page.locator('.search-row.top').waitFor();
  const [typed] = await rowBoxes(page);
  assert.deepEqual(typed, top, 'the first row moved when the query came');
  await page.screenshot({ path: join(SHOTS, 'search-typed.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

check('opening a result puts it first once; long press removes one recent result or all (R45)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, SAMPLE_RECENTS);
  await page.locator('input.search').fill('cam');
  await page.locator('.search-row', { hasText: 'Camera' }).first().click();
  await page.locator('input.search').waitFor();
  await page.waitForFunction(() => document.querySelector('input.search')?.value === '');
  assert.deepEqual((await rowTitles(page)).slice(0, 2), ['Camera', 'pizza']);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('florb.search.recents') ?? '[]'));
  assert.equal(stored.length, SAMPLE_RECENTS.length, 'a result is in the list twice');
  await longPress(page, page.locator('.search-row', { hasText: 'pizza' }));
  await page.locator('.menu').getByText('Remove from recent', { exact: true }).click();
  assert.deepEqual(await rowTitles(page), ['Camera', 'Dana Levi', 'New incognito tab', 'Milk']);
  await longPress(page, page.locator('.search-row', { hasText: 'Milk' }));
  await page.locator('.menu').getByText('Clear all recent', { exact: true }).click();
  assert.equal(await page.locator('.search-row').count(), 0);
  assert(await page.locator('.search-hint').isVisible(), 'no hint after Clear');
  assert.deepEqual(errors, []);
  await context.close();
});

check('long press on a search result adds it to Home: app, shortcut, contact, web search, provider link; a sum has no menu (R47)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID, 'pane:home': { items: [] } }, []);
  const add = async (query, title) => {
    await page.locator('input.search').fill(query);
    const row = page.locator('.search-row', { has: page.locator('.search-title', { hasText: new RegExp(`^${title}$`) }) });
    await row.first().waitFor();
    // The first line: chips under it have their own menu.
    await longPress(page, row.first().locator('.search-line'));
    await page.locator('.menu').getByText('Add to Home', { exact: true }).click({ timeout: 3000 }).catch(problem => {
      throw new Error(`${query}: ${problem.message}`);
    });
  };
  await add('camera', 'Camera');
  await add('incog', 'New incognito tab');
  await add('dana', 'Dana Levi');
  await add('weather', 'weather');
  await add('milk', 'Milk');
  await page.locator('input.search').fill('2+2');
  await longPress(page, page.locator('.search-row.top'));
  assert.equal(await page.locator('.menu').count(), 0, 'a sum has a menu');
  const items = (await stored(page))['pane:home'].items;
  assert.deepEqual(
    items.map(item => item.tile),
    [
      { kind: 'app', packageName: 'sample.camera' },
      { kind: 'shortcut', packageName: 'sample.chrome', shortcutId: 'incognito', label: 'New incognito tab' },
      { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi' },
      { kind: 'link', url: 'https://www.google.com/search?q=weather', label: 'weather' },
      { kind: 'link', url: 'https://groceries.example/list#milk', label: 'Milk' },
    ],
  );
  assert.equal(new Set(items.map(item => `${item.col},${item.row}`)).size, 5);
  // The new tiles on the grid: names, icons, a tap that opens them, a long press menu.
  await page.goto(`${origin}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  for (const label of ['Camera', 'New incognito tab', 'Dana Levi', 'weather', 'Milk']) {
    const icon = await page.locator(`.tile[aria-label="${label}"] .icon, .tile[aria-label="${label}"] .icon-letter`).first().boundingBox();
    assert(icon !== null && icon.width === 54 && icon.height === 54, `${label}: icon ${JSON.stringify(icon)}`);
  }
  await page.screenshot({ path: join(SHOTS, 'home-new-tiles.png') });
  await page.locator('.tile[aria-label="weather"]').click();
  await page.waitForTimeout(100);
  assert(requests.some(text => text.includes('openLinkTile') && text.includes(items[3].id)), `no openLinkTile: ${requests}`);
  await longPress(page, page.locator('.tile[aria-label="Dana Levi"]'));
  await page.locator('.menu').getByText('Remove', { exact: true }).click();
  assert.equal((await stored(page))['pane:home'].items.length, 4);
  assert.deepEqual(errors, []);
  await context.close();
});

check('Add to Home from search on a full Home says so and adds nothing (R47)', async () => {
  const full = Array.from({ length: GRID.columns * GRID.rows }, (_, index) => appItem(`a${index}`, index % GRID.columns, Math.floor(index / GRID.columns), 'clock'));
  const { page, context, errors } = await openSearch({ grid: GRID, 'pane:home': { items: full } }, []);
  await page.locator('input.search').fill('weather');
  await longPress(page, page.locator('.search-row', { hasText: 'Search the web' }).first());
  await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  await page.locator('.notice', { hasText: 'Home is full' }).waitFor();
  assert.equal((await stored(page))['pane:home'].items.length, full.length);
  assert.deepEqual(errors, []);
  await context.close();
});

const rowOf = (page, title) => page.locator('.search-row', { has: page.locator('.search-title', { hasText: new RegExp(`^${title.replace(/[.+*?()[\]\\]/g, '\\$&')}$`) }) }).first();
const subtitles = page => page.locator('.search-row .search-subtitle').allTextContents();
const tap = async locator => {
  await locator.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, buttons: 1 });
  await locator.dispatchEvent('pointerup', { pointerId: 1, isPrimary: true, button: 0, buttons: 0 });
};

const chipLabels = row => row.locator('.search-chip').evaluateAll(chips => chips.map(chip => chip.getAttribute('aria-label')));

/** A horizontal or vertical drag on a row with the mouse: pointer events like a finger. */
async function dragRow(page, locator, dx, dy) {
  const box = await locator.locator('.search-line').boundingBox();
  assert(box !== null, 'no row to drag');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(x + (dx * step) / 8, y + (dy * step) / 8);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(80);
}

check('a contact is one row: the whole name on the first line, chips with labels under it that wrap; late rows move no row (R53, R65)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  await page.locator('input.search').fill('dan');
  await rowOf(page, 'Dana Levi').waitFor();
  const webTop = await rowOf(page, 'dan').evaluate(row => row.getBoundingClientRect().top);
  await page.locator('input.search').fill('dana');
  // The local rows show in the frame of the key press: the web row keeps its place while the phone answers.
  assert.equal(await rowOf(page, 'dana').evaluate(row => row.getBoundingClientRect().top), webTop, 'the web row moved');
  const dana = rowOf(page, 'Dana Levi');
  await dana.waitFor();
  await page.waitForTimeout(50);
  const titles = await rowTitles(page);
  assert.equal(titles.filter(title => title === 'Dana Levi').length, 1, 'the person shows twice');
  const labels = await chipLabels(dana);
  for (const label of ['Mobile · Default', 'WhatsApp', 'Work', 'Home · Default', 'kindle', 'Messages', 'Phone', 'Gmail']) {
    assert(labels.includes(label), `no chip ${label}: ${labels}`);
  }
  assert.equal(new Set(labels).size, labels.length, `two chips with one label: ${labels}`);
  // No chip cuts the name, and the chips wrap to more lines.
  const title = await dana.locator('.search-title').evaluate(element => ({ cut: element.scrollWidth > element.clientWidth, width: element.getBoundingClientRect().width }));
  assert(!title.cut && title.width > 250, `the name is cut: ${JSON.stringify(title)}`);
  const lines = await dana.locator('.search-chip').evaluateAll(chips => new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size);
  assert(lines >= 2, `the chips do not wrap: ${lines} line`);
  const height = await dana.evaluate(row => row.getBoundingClientRect().height);
  await page.waitForTimeout(300);
  assert.equal(await dana.evaluate(row => row.getBoundingClientRect().height), height, 'the row grew after it came');
  await page.screenshot({ path: join(SHOTS, 'search-contact.png') });
  await tap(dana.locator('.search-chip[aria-label="WhatsApp"]'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('openContact') && text.includes('action: open')), `no WhatsApp: ${requests}`);
  // The recent result keeps the detail: the contact's name, the action, the label and the value.
  await page.waitForFunction(() => document.querySelector('input.search')?.value === '');
  assert.deepEqual((await subtitles(page))[0], 'Open · WhatsApp · Message +972 54-123-4567');
  assert.equal(await page.locator('.search-row').first().locator('.detail-badge').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

check('a narrow search (a mini card) keeps the whole name and wraps the chips (R65)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await page.setViewportSize({ width: 260, height: 700 });
  await page.locator('input.search').fill('dana');
  const dana = rowOf(page, 'Dana Levi');
  await dana.locator('.search-chip').first().waitFor();
  const title = await dana.locator('.search-title').evaluate(element => element.scrollWidth <= element.clientWidth);
  assert(title, 'the name is cut at 260 px');
  const overflow = await dana.locator('.search-chip').evaluateAll(chips => chips.some(chip => chip.getBoundingClientRect().right > innerWidth));
  assert(!overflow, 'a chip leaves the screen');
  await page.screenshot({ path: join(SHOTS, 'search-contact-narrow.png') });
  assert.deepEqual(errors, []);
  await context.close();
});

check('typed numbers, emails, links, places and settings pages act at once; person shortcuts without a contact are one row (R54)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  const first = async query => {
    await page.locator('input.search').fill(query);
    await page.locator('.search-row.top').waitFor();
    return [(await rowTitles(page))[0], (await subtitles(page))[0]];
  };
  assert.deepEqual(await first('+972541234567'), ['+972541234567', 'Call']);
  assert.deepEqual(await chipLabels(page.locator('.search-row.top')), ['Message', 'WhatsApp']);
  await page.screenshot({ path: join(SHOTS, 'search-number.png') });
  await tap(page.locator('.search-row.top .search-chip[aria-label="WhatsApp"]'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('quickAction') && text.includes('whatsapp')), `no WhatsApp: ${requests}`);
  assert.deepEqual(await first('dana@example.com'), ['dana@example.com', 'Email']);
  assert.deepEqual(await first('florb.app'), ['florb.app', 'Open in the browser']);
  assert.deepEqual(await first('navigate to Herzl 12'), ['Herzl 12', 'Directions']);
  await page.locator('input.search').fill('wifi');
  await tap(rowOf(page, 'Wi-Fi'));
  await page.waitForTimeout(50);
  assert(requests.some(text => text.includes('openSystemSettings') && text.includes('wifi')), `no settings: ${requests}`);
  await page.locator('input.search').fill('dentist');
  await rowOf(page, 'Dentist').waitFor();
  assert((await rowOf(page, 'Dentist').locator('.search-subtitle').textContent()).startsWith('Tomorrow'), 'the event has no day');
  assert.deepEqual(await chipLabels(rowOf(page, 'Dentist')), ['Navigate']);
  await page.locator('input.search').fill('yoni');
  await rowOf(page, 'Yoni Bar').waitFor();
  assert.deepEqual(await rowOf(page, 'Yoni Bar').locator('.search-subtitle').textContent(), 'Messages');
  assert.deepEqual(errors, []);
  await context.close();
});

check('Add to Home of a contact detail chip stores its kind, label and place, never the number; the tile does that action (R55)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID, 'pane:home': { items: [] } }, []);
  await page.locator('input.search').fill('dana');
  const chip = rowOf(page, 'Dana Levi').locator('.search-chip[aria-label="Mobile · Default"]');
  await chip.waitFor();
  await longPress(page, chip);
  await page.locator('.menu').getByText('Add to Home', { exact: true }).click();
  const [item] = (await stored(page))['pane:home'].items;
  assert.deepEqual(item.tile, { kind: 'contact', lookupKey: 'sample-dana', label: 'Dana Levi · Mobile', detail: { kind: 'phone', label: 'Mobile', index: 0, action: 'call' } });
  await page.goto(`${origin}/launcher/grid.html#pane=home`);
  await page.locator('.item').first().waitFor();
  assert.equal(await page.locator('.tile[aria-label="Dana Levi · Mobile"] .detail-badge').count(), 1, 'the tile has no action sign');
  await page.screenshot({ path: join(SHOTS, 'home-detail-tile.png') });
  await page.locator('.tile[aria-label="Dana Levi · Mobile"]').click();
  await page.waitForTimeout(100);
  assert(requests.some(text => text.includes('openContact') && text.includes('action: call')), `no call: ${requests}`);
  assert.deepEqual(errors, []);
  await context.close();
});

check('Search settings turn a source off: with contacts off the person is one row of app shortcuts (R54)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await tap(page.locator('.search-settings-link'));
  await page.locator('.sheet h2', { hasText: 'Search settings' }).waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, 'search-settings.png') });
  await tap(page.locator('.sheet .row', { hasText: 'Contacts and their details' }));
  assert.deepEqual((await stored(page)).searchSettings, { off: ['contacts'] });
  await page.mouse.click(200, 40);
  await page.locator('input.search').fill('dana');
  await rowOf(page, 'Dana Levi').waitFor();
  assert.deepEqual(await chipLabels(rowOf(page, 'Dana Levi')), ['Messages', 'Phone', 'Gmail']);
  assert.deepEqual(errors, []);
  await context.close();
});

check('a swipe right or left on a row runs its action; a vertical move does not; settings change the action of a type (R66)', async () => {
  const { page, context, errors, requests } = await openSearch({ grid: GRID }, []);
  const asked = text => requests.filter(request => request.includes(text)).length;
  await page.locator('input.search').fill('+972541234567');
  const number = page.locator('.search-row.top');
  await number.waitFor();
  assert.equal(await number.getAttribute('data-florb-swipe'), 'right left');
  // A short move slides back and does nothing.
  await dragRow(page, number, 40, 0);
  assert.equal(asked('quickAction'), 0, 'a short swipe ran');
  // A vertical move is the list's: no swipe, no tap.
  await dragRow(page, number, 4, 160);
  assert.equal(asked('quickAction'), 0, 'a vertical move ran an action');
  // Right: Call (the default of a typed number).
  await dragRow(page, number, 220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('call')).length, 1, `no call: ${requests}`);
  // Left: Message.
  await page.locator('input.search').fill('+972541234567');
  await dragRow(page, page.locator('.search-row.top'), -220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('message')).length, 1, `no message: ${requests}`);
  // Search settings: a right swipe on a typed number opens WhatsApp.
  await page.locator('input.search').fill('');
  await tap(page.locator('.search-settings-link'));
  const numbers = page.locator('.swipe-type', { hasText: 'Typed numbers' });
  await numbers.waitFor();
  await tap(numbers.locator('.row', { hasText: 'Swipe right' }).getByRole('radio', { name: 'WhatsApp' }));
  assert.deepEqual((await stored(page)).searchSettings.swipes, { number: { right: 'whatsapp', left: 'message' } });
  await page.mouse.click(200, 40);
  await page.locator('input.search').fill('+972541234567');
  await dragRow(page, page.locator('.search-row.top'), 220, 0);
  assert.equal(requests.filter(text => text.includes('quickAction') && text.includes('whatsapp')).length, 1, `no WhatsApp: ${requests}`);
  assert.deepEqual(errors, []);
  await context.close();
});

check('a vertical touch drag that starts on a row with side swipes scrolls the results, at full size and in a portal (R66, R68)', async () => {
  // A portal of 4 × 2 cells is about this size on a phone.
  for (const viewport of [{ width: 412, height: 915 }, { width: 380, height: 190 }]) {
    const { page, context, errors } = await openSearch({ grid: GRID }, [], { viewport, hasTouch: true });
    await page.locator('input.search').fill('a');
    const row = page.locator('.search-row[data-florb-swipe~="left"]').first();
    await row.waitFor();
    await page.locator('input.search').blur();
    const box = await row.boundingBox();
    assert(box !== null, 'no row with side swipes');
    const cdp = await context.newCDPSession(page);
    // Single touch events: Chromium's own Input.synthesizeScrollGesture scrolls nothing on Linux (the CI runner).
    const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    for (let step = 1; step <= 10; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: finger.x, y: finger.y - step * 10 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(200);
    const scrolled = await page.locator('.search-results').evaluate(element => element.scrollTop);
    assert(scrolled > 50, `the results scrolled ${scrolled} px at ${viewport.width} × ${viewport.height}`);
    assert.equal(await page.locator('.search-row.swiping').count(), 0, 'a row swiped');
    assert.deepEqual(errors, []);
    await context.close();
  }
});

check('long press on a chip: never show WhatsApp here; the settings list it with the apps that never message (R64)', async () => {
  const { page, context, errors } = await openSearch({ grid: GRID }, []);
  await page.locator('input.search').fill('dana');
  const dana = rowOf(page, 'Dana Levi');
  const whatsapp = dana.locator('.search-chip[aria-label="WhatsApp"]');
  await whatsapp.waitFor();
  await longPress(page, whatsapp);
  await page.locator('.menu').getByText('Never show WhatsApp here', { exact: true }).click();
  assert.deepEqual((await stored(page)).searchSettings.handlers, { defaults: {}, blocked: { message: ['com.whatsapp'] }, hidden: [] });
  await page.waitForTimeout(50);
  assert(!(await chipLabels(dana)).includes('WhatsApp'), 'the WhatsApp chip still shows');
  // A long press on an app row hides the app from search.
  await page.locator('input.search').fill('camera');
  await longPress(page, rowOf(page, 'Camera').locator('.search-line'));
  await page.locator('.menu').getByText('Never show Camera in search', { exact: true }).click();
  await page.waitForTimeout(50);
  assert.equal(await rowOf(page, 'Camera').count(), 0, 'a hidden app shows');
  await page.locator('input.search').fill('');
  await tap(page.locator('.search-settings-link'));
  const messages = page.locator('.handler-kind', { hasText: 'Message' });
  await messages.waitFor();
  assert.equal(await messages.locator('.search-chip', { hasText: 'WhatsApp' }).count(), 1, 'the settings do not list WhatsApp');
  // The default app for email: a pick from the apps that send email.
  await tap(page.locator('.row[aria-label="App for Email"]'));
  await page.locator('.picker-app', { hasText: 'Gmail' }).waitFor();
  assert.equal(await page.locator('.picker-app').count(), 1, 'the picker shows apps that do not send email');
  await tap(page.locator('.picker-app', { hasText: 'Gmail' }));
  assert.deepEqual((await stored(page)).searchSettings.handlers.defaults, { email: 'sample.gmail' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'search-settings-handlers.png') });
  assert.deepEqual(errors, []);
  await context.close();
});
