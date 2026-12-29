/** The canvas pane (README R75). */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { SHOTS, check, openPage, pixel, GRID, NINE, stored, longPressAt, longPress } from './lib.mjs';

check('canvas: tiles anywhere, drag with snap, size and turn handles, layers, add text, taps (R75)', async () => {
  const items = [
    { id: 'cam', x: 40, y: 120, w: 80, h: 96, tile: { kind: 'app', packageName: 'sample.camera' } },
    { id: 'title', x: 24, y: 48, w: 280, h: 56, rotation: -15, tile: { kind: 'text', text: 'Good morning', size: 32, bold: true, align: 'start' } },
    { id: 'box', x: 200, y: 260, w: 176, h: 176, tile: { kind: 'folder', name: 'Tools', tiles: NINE.slice(0, 5).map(name => ({ id: `box:${name}`, tile: { kind: 'app', packageName: name } })), overflow: 'preview' } },
    { id: 'glance', x: 16, y: 600, w: 380, h: 112, tile: { kind: 'glance', lines: 1, units: 'celsius', city: 'Amsterdam' } },
  ];
  const { page, context, errors } = await openPage('canvas.html#pane=canvas', { grid: GRID, 'canvas:canvas': { snap: true, items } });
  const requests = [];
  page.on('console', async message => requests.push(await Promise.all(message.args().map(arg => arg.jsonValue()))));
  const canvasOf = async () => (await stored(page))['canvas:canvas'];
  const box = id => page.locator('.canvas-item').nth(items.findIndex(item => item.id === id));
  const cam = await box('cam').boundingBox();
  assert.deepEqual([cam.x, cam.y, cam.width, cam.height], [40, 120, 80, 96]);
  await page.locator('.glance-weather').getByText('18°').waitFor();
  await page.screenshot({ path: join(SHOTS, 'canvas.png') });
  // A tap opens the app; a tap on the folder opens it.
  await page.mouse.click(80, 160);
  await page.waitForTimeout(150);
  assert(requests.some(args => args[1]?.type === 'launch' && args[1].packageName === 'sample.camera'), 'no launch');
  await page.mouse.click(288, 348);
  await page.locator('.folder-overlay, .overlay').first().waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  // Long press and drag: the app lands on the 8-pixel grid.
  await page.mouse.move(80, 160);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(100, 180, { steps: 4 });
  await page.mouse.move(117, 181, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const after = (await canvasOf()).items.find(item => item.id === 'cam');
  assert.deepEqual([after.x, after.y], [80, 144]);
  // Size and turn: the size handle grows the box around its centre; the turn handle turns it in steps of 15°.
  await longPress(page, box('box'));
  await page.locator('.menu').getByText('Size and turn', { exact: true }).click();
  const size = await page.locator('.canvas-size').boundingBox();
  await page.mouse.move(size.x + 22, size.y + 22);
  await page.mouse.down();
  await page.mouse.move(size.x + 22 + 16, size.y + 22 + 8, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  let folder = (await canvasOf()).items.find(item => item.id === 'box');
  assert.deepEqual([folder.x, folder.y, folder.w, folder.h], [184, 252, 208, 192]);
  const turn = await page.locator('.canvas-turn').boundingBox();
  const centre = { x: folder.x + folder.w / 2, y: folder.y + folder.h / 2 };
  await page.mouse.move(turn.x + 22, turn.y + 22);
  await page.mouse.down();
  await page.mouse.move(centre.x + 100, centre.y - 100, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  folder = (await canvasOf()).items.find(item => item.id === 'box');
  assert.equal(folder.rotation, 45);
  await page.screenshot({ path: join(SHOTS, 'canvas-edit.png') });
  await page.mouse.click(30, 860);
  // Layers: Send to back puts it first.
  await longPress(page, page.locator('.canvas-item').filter({ hasText: 'Good morning' }));
  await page.locator('.menu').getByText('Send to back', { exact: true }).click();
  assert.equal((await canvasOf()).items[0].id, 'title');
  // Add text at an empty place.
  await longPressAt(page, 200, 500);
  await page.locator('.menu').getByText('Add text', { exact: true }).click();
  await page.locator('.sheet').getByLabel('Text').fill('Hello');
  await page.locator('.sheet').getByLabel('Text').press('Enter');
  const text = (await canvasOf()).items.at(-1);
  assert.equal(text.tile.kind, 'text');
  assert.equal(text.tile.text, 'Hello');
  assert.equal(text.x % 8, 0);
  assert.deepEqual(errors, []);
  await context.close();
});
