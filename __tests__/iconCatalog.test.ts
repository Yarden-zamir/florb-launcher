import { catalogShard, downloadPack, parseIconPack, withCatalog } from '../src/iconPack';
import { SHARDS, paletteOf, shardOf, spacedPath, tile } from '../packs/neo-minimal/catalog.mjs';

const { createHash } = require('node:crypto') as { createHash: (type: string) => { update(text: string): { digest(form: string): string } } };
const { readFileSync } = require('node:fs') as { readFileSync: (file: string, form: string) => string };
declare const __dirname: string;

const ICON = 'data:image/svg+xml,%3Csvg/%3E';
const URL_ = 'https://packs.example.com/neo/pack.json?v=3';
const PACK = { florbIconPack: 1, id: 'neo', name: 'Neo', version: '1-abc', icons: { 'com.own': ICON }, catalog: { path: 'cat-1', shards: 4 } };

/** A site with the pack and its shards. `asked` lists the addresses. */
function site(catalog: Record<string, string>, broken = false) {
  const asked: string[] = [];
  const answer = (url: string) => {
    asked.push(url);
    const shard = /\/neo\/cat-1\/(\d+)\.json$/.exec(url)?.[1];
    if (shard === undefined) return new Response(JSON.stringify(PACK));
    return broken ? new Response('', { status: 404 }) : new Response(JSON.stringify(Object.fromEntries(Object.entries(catalog).filter(([name]) => catalogShard(name, 4) === Number(shard)))));
  };
  return { asked, fetch: (async (url: string) => answer(url)) as unknown as typeof fetch };
}

async function load(apps: string[], from: ReturnType<typeof site>) {
  return withCatalog(await downloadPack('florb:neo', URL_, from.fetch), URL_, apps, from.fetch);
}

describe('withCatalog', () => {
  it('adds the icons of installed apps that the pack does not draw, and asks only for whole shards', async () => {
    const from = site({ 'com.more': `${ICON}1`, 'com.own': `${ICON}2`, 'com.not.installed': `${ICON}3` });
    const { json, pack } = await load(['com.own', 'com.more', 'com.unknown', 'com.more.10'], from);
    expect(pack.icons).toEqual({ 'com.own': ICON, 'com.more': `${ICON}1` });
    expect(parseIconPack(json)).toEqual(pack);
    expect(from.asked.slice(1).every(url => /^https:\/\/packs\.example\.com\/neo\/cat-1\/[0-3]\.json$/.test(url))).toBe(true);
    expect(from.asked.join()).not.toContain('com.');
  });

  it('has another version after an install, and the same one for the same apps', async () => {
    const catalog = { 'com.more': ICON, 'com.new': ICON };
    const versions = await Promise.all([['com.own'], ['com.more'], ['com.more', 'com.own'], ['com.more', 'com.new']].map(async apps => (await load(apps, site(catalog))).pack.version));
    expect(versions[0]).toBe('1-abc');
    expect(versions[1]).toBe(versions[2]);
    expect(new Set(versions).size).toBe(3);
  });

  it('asks for nothing when the pack draws every app, and fails as a whole when a shard is missing', async () => {
    const from = site({});
    await load(['com.own'], from);
    expect(from.asked).toHaveLength(1);
    await expect(load(['com.more'], site({}, true))).rejects.toThrow('404');
  });

  it('refuses a catalogue outside its own folder', () => {
    for (const catalog of [{ path: '../x', shards: 4 }, { path: 'a/b', shards: 4 }, { path: 'a', shards: 0 }, { path: 'a', shards: 1.5 }]) {
      expect(() => parseIconPack(JSON.stringify({ ...PACK, catalog }))).toThrow('catalog');
    }
  });
});

describe('packs/neo-minimal/catalog.mjs', () => {
  it('puts an app into the shard where the phone looks', () => {
    for (const name of ['com.spotify.music', 'org.telegram.messenger', 'a.b', 'com.example.app.with.a.long_Name0']) {
      expect(shardOf(name)).toBe(catalogShard(name, SHARDS));
    }
  });

  it('pack.json names this version of the script; run make.py after a change', () => {
    const folder = `${__dirname}/../packs/neo-minimal`;
    const hash = createHash('sha256').update(readFileSync(`${folder}/catalog.mjs`, 'utf8')).digest('hex').slice(0, 8);
    expect(JSON.parse(readFileSync(`${folder}/pack.json`, 'utf8')).catalog).toEqual({ path: `neo-minimal-${hash}`, shards: SHARDS });
  });

  it('picks the palette colour of a brand', () => {
    expect(['1DB954', 'FF0000', '26A5E4', '000000', 'FFFC00', '5865F2', 'FFFFFF', 'FF7139'].map(paletteOf)).toEqual(['green', 'red', 'info', 'black', 'yellow', 'accent', 'white', 'orange']);
  });

  it('reads compact paths, and refuses what it does not know', () => {
    expect(spacedPath('M1.5.5-2 3a1 1 0 01.5.5Z')).toBe('M1.5 0.5 -2 3a1 1 0 0 1 0.5 0.5Z');
    expect(() => spacedPath('M1')).toThrow('M has 1 numbers');
    const line = '<svg width="192" height="192" fill="none" stroke="#000" stroke-width="12"><path d="M1 2h3"/></svg>';
    expect(tile(line, 'accent')).toContain('fill="none" stroke="#FFFFFF" stroke-width="16.2"');
    expect(() => tile(line.replace('#000', '#123'), 'accent')).toThrow('stroke #123');
    expect(() => tile(line.replace('path', 'image'), 'accent')).toThrow('<image>');
  });
});
