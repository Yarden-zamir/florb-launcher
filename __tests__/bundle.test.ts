import { PUBLIC_KEY, WHOLE_LIMIT, checkBundle, makeBundle, publicKeyFromHex } from '../bin/bundle-lib.mjs';
import { parseConfig } from '../src/config';
import { BUNDLE_SIZE_LIMIT, parseBundleStatus } from '../src/bundleStatus';
import { seedConfig } from '../src/seed';

// The root project has no Node types (React Native's fetch would clash with Node's): these few are typed here.
declare const __dirname: string;
type KeyPair = { publicKey: unknown; privateKey: unknown };
const { generateKeyPairSync } = require('node:crypto') as { generateKeyPairSync: (type: 'ed25519') => KeyPair };
const { readFileSync } = require('node:fs') as { readFileSync: (path: string, encoding: 'utf8') => string };

const files = { 'grid.html': '<p>grid</p>', 'drawer.html': '<p>drawer</p>', 'search.html': '<p>search</p>', 'sheet.html': '<p>sheet</p>', 'canvas.html': '<p>canvas</p>', 'assets/a.js': 'let a = "ü";' };
const { publicKey, privateKey } = generateKeyPairSync('ed25519');

describe('signed bundles', () => {
  it('signs a bundle that checks with the same key and fails with another or when changed', () => {
    const text = makeBundle({ files, version: 'v1', minAppVersionCode: 13, sequence: 1, privateKey });
    expect(checkBundle(text, publicKey)).toEqual({ version: 'v1', minAppVersionCode: 13, sequence: 1, files });
    expect(() => checkBundle(text)).toThrow('signature');
    expect(() => checkBundle(text.replace('drawer<', 'drawer!<'), publicKey)).toThrow('signature');
  });

  it('refuses to sign a bundle that the phone would refuse', () => {
    expect(() => makeBundle({ files: { ...files, '../x.js': '' }, version: 'v1', minAppVersionCode: 13, sequence: 1, privateKey })).toThrow('../x.js');
    expect(() => makeBundle({ files: { ...files, 'logo.png': '' }, version: 'v1', minAppVersionCode: 13, sequence: 1, privateKey })).toThrow('logo.png');
    const noSearch: Record<string, string> = { ...files };
    delete noSearch['search.html'];
    expect(() => makeBundle({ files: noSearch, version: 'v1', minAppVersionCode: 13, sequence: 1, privateKey })).toThrow('search.html');
  });

  it('signs only a whole-number sequence that the phone can read (RB8)', () => {
    for (const sequence of [0, 1.5, WHOLE_LIMIT + 1, undefined]) {
      expect(() => makeBundle({ files, version: 'v1', minAppVersionCode: 13, sequence, privateKey })).toThrow('sequence');
    }
  });

  // The Kotlin tests read the same fixtures (scripts/make-bundle-fixtures.mjs), so both sides read one format.
  it('reads the shared fixtures like LauncherBundlesTest.kt', () => {
    const resources = `${__dirname}/../android/app/src/test/resources`;
    const key = publicKeyFromHex(readFileSync(`${resources}/bundle-key.txt`, 'utf8').trim());
    expect(checkBundle(readFileSync(`${resources}/bundle-ok.json`, 'utf8'), key)).toMatchObject({ version: 'test-1', minAppVersionCode: 13, sequence: 5 });
    expect(checkBundle(readFileSync(`${resources}/bundle-newer-app.json`, 'utf8'), key)).toMatchObject({ minAppVersionCode: 999 });
    expect(() => checkBundle(readFileSync(`${resources}/bundle-no-sequence.json`, 'utf8'), key)).toThrow('rule of the format');
  });

  // Source of truth: the app's key and limit, and the tool's, must be the same.
  it('uses the same public key and size limit as the app', () => {
    const kotlin = readFileSync(`${__dirname}/../android/app/src/main/java/com/yardenzamir/florb/LauncherBundles.kt`, 'utf8');
    expect(kotlin).toContain(`const val PUBLIC_KEY = "${PUBLIC_KEY}"`);
    expect(kotlin).toContain(`const val SIZE_LIMIT = ${BUNDLE_SIZE_LIMIT.toLocaleString('en').split(',').join('_')}`);
  });

  it('takes only an https bundle address in the layout', () => {
    const config = seedConfig([]);
    const withBundle = (launcherBundle: unknown) => JSON.stringify({ ...config, settings: { ...config.settings, launcherBundle } });
    expect(parseConfig(withBundle('https://example.com/b.json')).settings.launcherBundle).toBe('https://example.com/b.json');
    expect(() => parseConfig(withBundle('http://example.com/b.json'))).toThrow('launcherBundle');
    expect(parseConfig(JSON.stringify(config)).settings).not.toHaveProperty('launcherBundle');
  });

  it('reads the status of the native side and crashes on another shape', () => {
    const status = { active: { version: 'v1', address: 'https://a/b' }, serving: 'bundle', pending: false, refused: null };
    expect(parseBundleStatus(JSON.stringify(status))).toEqual(status);
    expect(() => parseBundleStatus(JSON.stringify({ ...status, serving: 'web' }))).toThrow(TypeError);
  });
});
