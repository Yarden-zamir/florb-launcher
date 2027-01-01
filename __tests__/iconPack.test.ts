import { DEFAULT_SETTINGS, isIconPackId, parseConfig } from '../src/config';
import { DRAWN_PACKS, InvalidIconPackError, appList, downloadPack, parseIconPack, rankIconNames, resolveIcon, type LoadedPack } from '../src/iconPack';
import { seedConfig } from '../src/seed';

const { readFileSync } = require('node:fs') as { readFileSync: (file: string, form: string) => string };
declare const __dirname: string;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const SVG = 'data:image/svg+xml;utf8,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/%3E';

const pack = {
  florbIconPack: 1,
  id: 'paper-2',
  name: 'Paper',
  version: '1.0',
  icons: { 'com.android.chrome': PNG, 'org.mozilla.firefox': 'https://icons.example.com/firefox.svg' },
  extras: { 'chrome dark': SVG },
  fallback: { background: SVG, scale: 0.7 },
};
const parse = (change: object) => parseIconPack(JSON.stringify({ ...pack, ...change }));

describe('packs that the phone draws', () => {
  it('are the packs of IconStyle.kt', () => {
    const source = readFileSync(`${__dirname}/../android/app/src/main/java/com/yardenzamir/florb/IconStyle.kt`, 'utf8');
    expect([...source.matchAll(/^ {2}[A-Z_]+\("(florb:drawn:[^"]+)", "([^"]+)"/gm)].map(([, id, name]) => ({ id, name }))).toEqual(DRAWN_PACKS);
  });

  it('have ids that every version accepts in a layout, and that no imported pack can have', () => {
    for (const { id } of DRAWN_PACKS) {
      const seed = seedConfig([]);
      const config = { ...seed, settings: { ...seed.settings, iconPack: id, iconOverrides: { 'com.a': { kind: 'pack', pack: id, icon: 'com.a' } } } };
      expect(parseConfig(JSON.stringify(config)).settings).toMatchObject({ iconPack: id, iconOverrides: config.settings.iconOverrides });
      expect(isIconPackId(id)).toBe(true);
      expect(() => parse({ id: id.replace('florb:', '') })).toThrow('lower-case letters');
    }
  });
});

describe('Florb icon pack format', () => {
  it('accepts a full pack and fills optional parts', () => {
    expect(parse({})).toEqual({ ...pack, fallback: { background: SVG, mask: null, overlay: null, scale: 0.7, monochrome: null, generate: null }, live: {}, catalog: null });
    const clock = '<svg viewBox="0 0 100 100"><style>.h{stroke:#000}</style><line class="h" transform="rotate({hourAngle} 50 50)"/></svg>';
    expect(parse({ live: { 'com.oneplus.deskclock': clock }, fallback: { background: SVG, monochrome: '#1a1a1a' } })).toMatchObject({
      live: { 'com.oneplus.deskclock': clock },
      fallback: { monochrome: '#1a1a1a' },
    });
    expect(parse({ extras: undefined, fallback: undefined })).toMatchObject({ extras: {}, fallback: null });
  });

  it('reads the style for generated icons, and skips a style that only a newer Florb knows', () => {
    const { generate } = require('../packs/neo-minimal/pack.json').fallback;
    const read = (value: unknown) => parse({ fallback: { background: SVG, generate: value } }).fallback?.generate;
    expect(read(generate)).toEqual(generate);
    expect(generate.palette.purple).toEqual(['#6C5CE7', '#FFFFFF']);
    expect(read({ style: 'hologram', depth: 3 })).toBeNull();
    expect(() => read('neo')).toThrow('needs a style');
    expect(() => read({ style: 'neo' })).toThrow('palette.red');
    expect(() => read({ ...generate, palette: { ...generate.palette, pink: ['#FF9EB0', 'black'] } })).toThrow('palette.pink');
  });

  it('rejects packs that would break or confuse the launcher, with a reason', () => {
    expect(() => parseIconPack('{')).toThrow(InvalidIconPackError);
    expect(() => parse({ florbIconPack: 2 })).toThrow('not a Florb icon pack');
    expect(() => parse({ id: 'Paper Pack' })).toThrow('id');
    expect(() => parse({ name: '' })).toThrow('name');
    expect(() => parse({ icons: { chrome: PNG } })).toThrow('invalid key');
    expect(() => parse({ icons: { 'com.android.chrome': 'http://example.com/a.png' } })).toThrow('https address');
    expect(() => parse({ icons: { 'com.android.chrome': 'data:text/html,<b>' } })).toThrow('data: address');
    expect(() => parse({ extras: { 'com.android.chrome': PNG } })).toThrow('both icons and extras');
    expect(() => parse({ fallback: { scale: 0.7 } })).toThrow('fallback needs');
    expect(() => parse({ fallback: { background: PNG, scale: 2 } })).toThrow('fallback.scale');
    expect(() => parse({ fallback: { background: PNG, monochrome: 'black' } })).toThrow('fallback.monochrome');
    expect(() => parse({ live: { 'com.a': '<img src=x>' } })).toThrow('live.com.a');
    expect(() => parse({ live: { calendar: '<svg/>' } })).toThrow('not a package name');
  });
});

describe('icon settings in the configuration', () => {
  const config = seedConfig([]);

  it('round-trips a pack choice and picked icons', () => {
    const settings = {
      ...config.settings,
      iconPack: 'android:com.example.pack',
      iconOverrides: { 'a.b': { kind: 'original' }, 'c.d': { kind: 'pack', pack: 'florb:paper', icon: 'chrome dark' } },
    };
    expect(parseConfig(JSON.stringify({ ...config, settings })).settings).toEqual(settings);
  });

  it('needs every icon setting: version 2 has no defaults for layouts from before', () => {
    const missing: Record<string, unknown> = { ...config.settings };
    delete missing.iconPackSources;
    expect(() => parseConfig(JSON.stringify({ ...config, settings: missing }))).toThrow('iconPackSources');
  });

  it('rejects unknown pack ids and override kinds', () => {
    const withSettings = (change: object) => JSON.stringify({ ...config, settings: { ...DEFAULT_SETTINGS, ...change } });
    expect(() => parseConfig(withSettings({ iconPack: 'paper' }))).toThrow('icon pack id');
    expect(() => parseConfig(withSettings({ iconOverrides: { 'a.b': { kind: 'other' } } }))).toThrow('kind is unknown');
  });
});

describe('which icon an app gets', () => {
  const loaded: LoadedPack = {
    id: 'florb:paper',
    icons: { 'a.pack': 'file:///pack/a.png' },
    fallback: { 'a.pack': 'file:///fallback/a.png', 'b.plain': 'file:///fallback/b.png' },
    live: { 'a.pack': { kind: 'svg', template: '<svg>{day}</svg>' }, 'd.live': { kind: 'svg', template: '<svg/>' } },
  };
  const settings = { iconPack: 'florb:paper' as const, iconOverrides: {} };
  const own = 'file:///own.png';

  it('prefers the pack icon, then the fallback, then the own icon', () => {
    expect(resolveIcon('a.pack', own, settings, loaded, {})).toEqual({ uri: 'file:///pack/a.png', source: 'pack', live: { kind: 'svg', template: '<svg>{day}</svg>' } });
    // A live icon without a static icon keeps the app's own icon under it.
    expect(resolveIcon('d.live', own, settings, loaded, {})).toEqual({ uri: own, source: 'pack', live: { kind: 'svg', template: '<svg/>' } });
    expect(resolveIcon('b.plain', own, settings, loaded, {})).toEqual({ uri: 'file:///fallback/b.png', source: 'fallback' });
    expect(resolveIcon('c.none', own, settings, loaded, {})).toEqual({ uri: own, source: 'original' });
  });

  it('puts the picked icon first, and "original" beats the pack', () => {
    const iconOverrides = {
      'a.pack': { kind: 'pack', pack: 'android:x.y', icon: 'z' },
      'b.plain': { kind: 'original' },
    } as const;
    const picked = { 'a.pack': 'file:///picked.png' };
    expect(resolveIcon('a.pack', own, { ...settings, iconOverrides }, loaded, picked).source).toBe('override');
    expect(resolveIcon('b.plain', own, { ...settings, iconOverrides }, loaded, picked)).toEqual({ uri: own, source: 'original' });
  });

  it('skips a picked icon that did not render, and a pack that is no longer active', () => {
    const iconOverrides = { 'a.pack': { kind: 'pack', pack: 'florb:paper', icon: 'gone' } } as const;
    expect(resolveIcon('a.pack', own, { ...settings, iconOverrides }, loaded, { 'a.pack': '' }).source).toBe('pack');
    expect(resolveIcon('a.pack', own, { iconPack: null, iconOverrides: {} }, loaded, {}).source).toBe('original');
  });
});

describe('app list for pack makers', () => {
  it('lists label and package name only, sorted by package name', () => {
    const list = appList([
      { label: 'Zed', packageName: 'b.zed', icon: 'file:///x' },
      { label: 'Alpha', packageName: 'a.alpha', icon: '' },
    ]);
    expect(list).toEqual({
      florbAppList: 1,
      apps: [
        { label: 'Alpha', packageName: 'a.alpha' },
        { label: 'Zed', packageName: 'b.zed' },
      ],
    });
  });
});

describe('icon picker order', () => {
  it('shows the icon for the package first, then names like the label, and filters by the search', () => {
    const app = { label: 'Google Chrome', packageName: 'com.android.chrome' };
    expect(rankIconNames(['camera', 'chrome_beta', 'com.android.chrome'], app, '')).toEqual(['com.android.chrome', 'chrome_beta', 'camera']);
    expect(rankIconNames(['camera', 'chrome_beta'], app, 'CAM')).toEqual(['camera']);
  });
});

describe('pack addresses (settings.iconPackSources)', () => {
  const config = seedConfig([]);
  const withSources = (iconPackSources: object) => JSON.stringify({ ...config, settings: { ...config.settings, iconPackSources } });

  it('keeps https addresses of Florb packs and refuses everything else', () => {
    expect(parseConfig(withSources({ 'florb:paper-2': 'https://packs.example.com/paper.json' })).settings.iconPackSources).toEqual({
      'florb:paper-2': 'https://packs.example.com/paper.json',
    });
    expect(() => parseConfig(withSources({ 'florb:paper-2': 'http://packs.example.com/paper.json' }))).toThrow('https');
    expect(() => parseConfig(withSources({ 'android:com.pack': 'https://packs.example.com/a.json' }))).toThrow('only Florb packs');
  });

  type Reply = { url?: string; status?: number; body?: string; length?: string };
  const fake = (reply: Reply) => {
    const calls: Array<RequestInit | undefined> = [];
    const impl = (async (url: string, init?: RequestInit) => {
      calls.push(init);
      return {
        url: reply.url ?? url,
        ok: (reply.status ?? 200) < 300,
        status: reply.status ?? 200,
        headers: { get: (name: string) => (name === 'content-length' ? reply.length ?? null : null) },
        text: async () => reply.body ?? JSON.stringify(pack),
      };
    }) as unknown as typeof fetch;
    return { impl, calls };
  };
  const URL_ = 'https://packs.example.com/paper.json';

  it('downloads without cookies and checks the pack', async () => {
    const { impl, calls } = fake({});
    await expect(downloadPack('florb:paper-2', URL_, impl)).resolves.toMatchObject({ pack: { id: 'paper-2' } });
    expect(calls[0]).toMatchObject({ credentials: 'omit' });
  });

  it('refuses a pack with another id, a redirect away from https, a large or a bad pack', async () => {
    await expect(downloadPack('florb:other', URL_, fake({}).impl)).rejects.toThrow('not "florb:other"');
    await expect(downloadPack('florb:paper-2', URL_, fake({ url: 'http://packs.example.com/paper.json' }).impl)).rejects.toThrow('not https');
    await expect(downloadPack('florb:paper-2', URL_, fake({ length: String(50_000_000) }).impl)).rejects.toThrow('larger');
    await expect(downloadPack('florb:paper-2', URL_, fake({ body: '{"florbIconPack":2}' }).impl)).rejects.toThrow(InvalidIconPackError);
    await expect(downloadPack('florb:paper-2', URL_, fake({ status: 404 }).impl)).rejects.toThrow('404');
    await expect(downloadPack('florb:paper-2', 'http://packs.example.com/paper.json', fake({}).impl)).rejects.toThrow('not an https');
  });
});
