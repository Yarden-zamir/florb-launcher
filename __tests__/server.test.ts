/**
 * @jest-environment node
 */
import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { AccessError, verifyAccessToken, type AccessSettings } from '../server/access';
import { handleApi, type Storage } from '../server/api';
import worker, { type Env } from '../server/worker';

function layout(label: string): Config {
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home')],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [{ id: label, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: label } }] } } },
  };
}

function memoryStorage(): Storage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return map.get(key) as T | undefined;
    },
    async put<T>(key: string, value: T) {
      map.set(key, structuredClone(value));
    },
    async delete(key: string) {
      return map.delete(key);
    },
  };
}

const noFetch: typeof fetch = async () => {
  throw new Error('This test makes no downloads');
};

function api(storage: Storage, method: string, path: string, body?: unknown, now = 1_000, fetchImpl = noFetch) {
  let id = 0;
  const request = new Request(`https://florb-sync.example.com${path}`, {
    method,
    headers: { 'x-florb-client': 'agent', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleApi(storage, request, { identity: { name: 'dev@example.com' }, now, newId: () => `id${(id += 1)}-${now}`, fetch: fetchImpl }).then(async response => ({
    status: response.status,
    body: (await response.json()) as Record<string, any>,
  }));
}

describe('sync API', () => {
  it('stores a configuration, replaces it from the current revision and keeps the old one', async () => {
    const storage = memoryStorage();
    expect((await api(storage, 'GET', '/api/config')).body.current).toBeNull();

    const first = await api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 1, client: 'agent', config: layout('a') });
    expect(first).toMatchObject({ status: 200, body: { outcome: 'accepted', current: { revision: 1, by: 'agent (dev@example.com)' } } });

    const second = await api(storage, 'PUT', '/api/config', { baseRevision: 1, editedAt: 2, client: 'agent', config: layout('b') }, 2_000);
    expect(second.body.current.revision).toBe(2);

    const history = await api(storage, 'GET', '/api/history');
    expect(history.body.history).toHaveLength(1);
    expect(history.body.history[0]).toMatchObject({ revision: 1, reason: 'replaced' });
    expect(history.body.history[0].config).toBeUndefined();

    const kept = await api(storage, 'GET', `/api/history/${history.body.history[0].id}`);
    expect(kept.body.kept.config).toEqual(layout('a'));
  });

  it('answers 409 with the current version when a write loses a conflict', async () => {
    const storage = memoryStorage();
    await api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 500, client: 'agent', config: layout('a') });
    const lost = await api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 100, client: 'phone', config: layout('b') }, 2_000);
    expect(lost.status).toBe(409);
    expect(lost.body).toMatchObject({ outcome: 'rejected', current: { revision: 1, config: layout('a') } });
    const history = await api(storage, 'GET', '/api/history');
    expect(history.body.history[0]).toMatchObject({ reason: 'conflict-lost', id: lost.body.keptId });
  });

  it('refuses a configuration that the launcher would refuse, and stores nothing', async () => {
    const storage = memoryStorage();
    const broken = { ...layout('a'), panes: [{ ...layout('a').panes[0], at: { x: 1, y: 0 } }] };
    const response = await api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 1, client: 'agent', config: broken });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('Home pane');
    expect((await api(storage, 'GET', '/api/config')).body.current).toBeNull();
  });

  it('stores the installed apps and reports when the phone was last seen', async () => {
    const storage = memoryStorage();
    await api(storage, 'PUT', '/api/apps', { apps: [{ label: 'Chat', packageName: 'com.chat', icon: 'ignored' }] }, 3_000);
    const apps = await api(storage, 'GET', '/api/apps');
    expect(apps.body.report).toEqual({ apps: [{ label: 'Chat', packageName: 'com.chat' }], uploadedAt: 3_000 });
    const status = await api(storage, 'GET', '/api/status', undefined, 4_000);
    expect(status.body).toMatchObject({ revision: 0, appsUploadedAt: 3_000, lastSeen: { agent: 4_000 } });
  });

  it('answers 404 for an unknown route and 400 for a body that is not JSON', async () => {
    const storage = memoryStorage();
    expect((await api(storage, 'DELETE', '/api/config')).status).toBe(404);
    const request = new Request('https://florb-sync.example.com/api/config', { method: 'PUT', body: '{nope' });
    const response = await handleApi(storage, request, { identity: { name: 'x' }, now: 1, newId: () => 'id', fetch: noFetch });
    expect(response.status).toBe(400);
  });
});

describe('icon pack download for the editor', () => {
  const PACK_URL = 'https://packs.example.com/paper.json';
  const pack = { florbIconPack: 1, id: 'paper', name: 'Paper', version: '1', icons: { 'com.chat': 'data:image/png;base64,iVBORw0KGgo=' } };
  const withSource = (): Config => ({ ...layout('a'), settings: { ...DEFAULT_SETTINGS, iconPack: 'florb:paper', iconPackSources: { 'florb:paper': PACK_URL } } });

  async function stored(): Promise<Storage> {
    const storage = memoryStorage();
    await api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 1, client: 'agent', config: withSource() });
    return storage;
  }

  it('answers the pack from the address in the stored layout, without cookies', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const fake: typeof fetch = async (input, init) => {
      calls.push([String(input), init]);
      return Response.json(pack);
    };
    const response = await api(await stored(), 'GET', '/api/icon-pack/florb%3Apaper', undefined, 2_000, fake);
    expect(response).toMatchObject({ status: 200, body: { id: 'paper', icons: { 'com.chat': expect.any(String) } } });
    expect(calls).toEqual([[PACK_URL, expect.objectContaining({ credentials: 'omit' })]]);
  });

  it('fetches nothing for a pack that the layout does not name, or that is not a Florb pack', async () => {
    const storage = await stored();
    expect((await api(storage, 'GET', '/api/icon-pack/florb%3Aother')).status).toBe(404);
    expect((await api(storage, 'GET', '/api/icon-pack/android%3Acom.pack')).status).toBe(400);
  });

  it('answers 502 when the address holds another pack', async () => {
    const fake: typeof fetch = async () => Response.json({ ...pack, id: 'stone' });
    const response = await api(await stored(), 'GET', '/api/icon-pack/florb%3Apaper', undefined, 2_000, fake);
    expect(response.status).toBe(502);
    expect(response.body.error).toContain('florb:stone');
  });
});

describe('Access token check', () => {
  const settings: AccessSettings = { teamDomain: 'team.cloudflareaccess.com', audiences: ['aud-1'] };
  const now = 1_700_000_000_000;
  let keys: CryptoKeyPair;
  let jwk: JsonWebKey & { kid: string };

  beforeAll(async () => {
    keys = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'key-1' };
  });

  const encode = (value: object | Uint8Array) => {
    const bytes = value instanceof Uint8Array ? value : new TextEncoder().encode(JSON.stringify(value));
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  };

  async function token(claims: object, kid = 'key-1'): Promise<string> {
    const head = `${encode({ alg: 'RS256', kid })}.${encode(claims)}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(head));
    return `${head}.${encode(new Uint8Array(signature))}`;
  }

  const good = { iss: 'https://team.cloudflareaccess.com', aud: ['aud-1'], exp: now / 1000 + 60, email: 'dev@example.com' };
  const fetchKeys = async () => [jwk];

  it('returns the email of a valid token', async () => {
    await expect(verifyAccessToken(await token(good), settings, now, fetchKeys)).resolves.toEqual({ name: 'dev@example.com' });
  });

  it.each([
    ['no token', null],
    ['expired', { ...good, exp: now / 1000 - 1 }],
    ['another team', { ...good, iss: 'https://other.cloudflareaccess.com' }],
    ['another application', { ...good, aud: ['aud-2'] }],
    ['no identity', { ...good, email: undefined }],
  ])('refuses a token with %s', async (_, claims) => {
    const value = claims === null ? null : await token(claims);
    await expect(verifyAccessToken(value, settings, now, fetchKeys)).rejects.toThrow(AccessError);
  });

  it('refuses a token with a changed payload', async () => {
    const [head, , signature] = (await token(good)).split('.');
    const forged = `${head}.${encode({ ...good, email: 'someone@example.com' })}.${signature}`;
    await expect(verifyAccessToken(forged, settings, now, fetchKeys)).rejects.toThrow('signature');
  });
});

describe('Worker routes', () => {
  const team = 'team.cloudflareaccess.com';
  let keys: CryptoKeyPair;
  let fetchSpy: jest.SpyInstance;
  const assets = jest.fn(async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`));
  const env = (): Env => ({
    STORE: { idFromName: () => 'launcher', get: () => ({ fetch: async () => new Response('store') }) },
    ASSETS: { fetch: assets },
    KITSHN_ACCESS_TEAM_DOMAIN: team,
    KITSHN_ACCESS_AUDIENCES: 'aud-1',
  });

  const encode = (value: object | Uint8Array) => {
    const bytes = value instanceof Uint8Array ? value : new TextEncoder().encode(JSON.stringify(value));
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  };

  async function accessToken(): Promise<string> {
    const claims = { iss: `https://${team}`, aud: ['aud-1'], exp: Math.floor(Date.now() / 1000) + 60, email: 'dev@example.com' };
    const head = `${encode({ alg: 'RS256', kid: 'worker-key' })}.${encode(claims)}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(head));
    return `${head}.${encode(new Uint8Array(signature))}`;
  }

  beforeAll(async () => {
    keys = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'worker-key' };
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ keys: [jwk] }));
  });

  afterAll(() => fetchSpy.mockRestore());
  beforeEach(() => assets.mockClear());

  const get = async (path: string, token: string | null) =>
    worker.fetch(new Request(`https://florb-sync.example.com${path}`, { headers: token === null ? {} : { 'cf-access-jwt-assertion': token } }), env());

  it('serves the editor files to a signed-in identity', async () => {
    const response = await get('/editor/assets/main.js', await accessToken());
    expect(await response.text()).toBe('asset /editor/assets/main.js');
  });

  it('refuses the editor files without a valid Access token', async () => {
    expect((await get('/editor/', null)).status).toBe(401);
    expect((await get('/editor/', 'not.a.token')).status).toBe(401);
    expect(assets).not.toHaveBeenCalled();
  });

  it('sends /editor to /editor/ and keeps other paths away from the assets', async () => {
    const token = await accessToken();
    const redirect = await get('/editor', token);
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('https://florb-sync.example.com/editor/');
    expect(await (await get('/editorial', token)).text()).toBe('store');
    expect(assets).not.toHaveBeenCalled();
  });
});
