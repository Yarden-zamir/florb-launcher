/**
 * @jest-environment node
 */
import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { AccessError, verifyAccessToken, type AccessSettings } from '../server/access';
import { BODY_LIMIT, handleApi, SEEN_WRITE_MS, type Live, type Storage } from '../server/api';
import { acceptLive, closeLive, liveOf, type LiveSocket, type LiveState } from '../server/live';
import { DIAGNOSTIC_TEXT_LIMIT, DIAGNOSTICS_KEEP, DIAGNOSTICS_PER_UPLOAD, LIVE_PING, LIVE_PONG, parseStatus, type Status } from '../src/remote/protocol';
import worker, { FlorbStore, type Env } from '../server/worker';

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

const noLive: Live = { seen: () => ({}), send: () => undefined };

function api(storage: Storage, method: string, path: string, body?: unknown, now = 1_000, fetchImpl = noFetch, live = noLive, client = 'agent') {
  let id = 0;
  const request = new Request(`https://florb-sync.example.com${path}`, {
    method,
    headers: { 'x-florb-client': client, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleApi(storage, request, { identity: { name: 'dev@example.com' }, now, newId: () => `id${(id += 1)}-${now}`, fetch: fetchImpl, live }).then(async response => ({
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

  it('takes a layout with much site data, and counts the limit in bytes', async () => {
    const storage = memoryStorage();
    const put = (text: string, sites: number) => {
      const data = Object.fromEntries(Array.from({ length: sites }, (_, index) => [`https://site${index}.example`, { data: text }]));
      const config = { ...layout('a'), appData: { ...layout('a').appData, ...data } };
      return api(storage, 'PUT', '/api/config', { baseRevision: 0, editedAt: 1, client: 'phone', config });
    };
    expect((await put('x'.repeat(200_000), 8)).status).toBe(200);
    // Three bytes a character: fewer characters than the limit, more bytes.
    expect(200_000 * 8).toBeLessThan(BODY_LIMIT);
    expect((await put('界'.repeat(200_000), 8)).status).toBe(413);
    expect((await api(storage, 'GET', '/api/config')).body.current.revision).toBe(1);
  });

  it('keeps one copy of each layout: repeated and alternating writes push nothing out of the history (RC4)', async () => {
    const storage = memoryStorage();
    let now = 10_000;
    const write = (label: string, editedAt: number, baseRevision: number) => api(storage, 'PUT', '/api/config', { baseRevision, editedAt, client: 'phone', config: layout(label) }, (now += 1));
    await write('server', 500, 0);
    await write('only copy', 1, 0);
    for (let round = 0; round < 60; round += 1) {
      await write(`lost-${round % 2}`, 2, 0);
    }
    for (let round = 0; round < 60; round += 1) {
      await write(`turn-${round % 2}`, 1_000 + round, 1 + round);
    }
    const { history } = (await api(storage, 'GET', '/api/history')).body;
    const kept = await Promise.all(history.map(async (entry: { id: string }) => (await api(storage, 'GET', `/api/history/${entry.id}`)).body.kept));
    const labels = kept.map(version => [version.reason, version.config.appData[LAUNCHER_ORIGIN]['pane:home'].items[0].id]);
    expect(labels.sort()).toEqual([
      ['conflict-lost', 'lost-0'],
      ['conflict-lost', 'lost-1'],
      ['conflict-lost', 'only copy'],
      ['replaced', 'server'],
      ['replaced', 'turn-0'],
      ['replaced', 'turn-1'],
    ]);
  });

  it('stores the installed apps and reports when the phone was last seen', async () => {
    const storage = memoryStorage();
    await api(storage, 'PUT', '/api/apps', { apps: [{ label: 'Chat', packageName: 'com.chat', icon: 'ignored' }] }, 3_000);
    const apps = await api(storage, 'GET', '/api/apps');
    expect(apps.body.report).toEqual({ apps: [{ label: 'Chat', packageName: 'com.chat' }], uploadedAt: 3_000 });
    const status = await api(storage, 'GET', '/api/status', undefined, 4_000);
    expect(status.body).toMatchObject({ revision: 0, appsUploadedAt: 3_000, lastSeen: { agent: 4_000 } });
  });

  it('stores the widget report of the phone, and refuses a bad provider name (README R73, RC21)', async () => {
    const storage = memoryStorage();
    const provider = { provider: 'com.clock/.Digital', label: 'Clock', app: 'Clock', minWidth: 180, minHeight: 100, minResizeWidth: 0, minResizeHeight: 0, maxResizeWidth: 0, maxResizeHeight: 0, targetCellWidth: 2, targetCellHeight: 1, resize: 'both', paddingWidth: 16, paddingHeight: 16 };
    const report = { providers: [provider], panes: { aw: { width: 412, height: 780 } } };
    expect((await api(storage, 'PUT', '/api/widgets', { ...report, extra: 'ignored' }, 5_000)).body).toEqual({ uploadedAt: 5_000 });
    expect((await api(storage, 'GET', '/api/widgets')).body.report).toEqual({ ...report, uploadedAt: 5_000 });
    expect((await api(storage, 'GET', '/api/status', undefined, 6_000)).body).toMatchObject({ widgetsUploadedAt: 5_000 });
    const bad = await api(storage, 'PUT', '/api/widgets', { providers: [{ ...provider, provider: 'com.clock' }], panes: {} }, 7_000);
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('providers[0].provider');
    expect((await api(storage, 'PUT', '/api/widgets', { providers: [{ ...provider, resize: 'diagonal' }], panes: {} })).status).toBe(400);
    expect((await api(storage, 'PUT', '/api/widgets', { providers: [], panes: { aw: { width: 0, height: 1 } } })).status).toBe(400);
    expect((await api(storage, 'GET', '/api/widgets')).body.report.uploadedAt).toBe(5_000);
  });

  it('answers 404 for an unknown route and 400 for a body that is not JSON', async () => {
    const storage = memoryStorage();
    expect((await api(storage, 'DELETE', '/api/config')).status).toBe(404);
    const request = new Request('https://florb-sync.example.com/api/config', { method: 'PUT', body: '{nope' });
    const response = await handleApi(storage, request, { identity: { name: 'x' }, now: 1, newId: () => 'id', fetch: noFetch, live: noLive });
    expect(response.status).toBe(400);
  });
});

describe('diagnostic log (docs/remote.md RC18)', () => {
  const line = (seq: number, t: number, text = `line ${seq}`) => ({ seq, t, tag: 'icons', text });

  it('keeps the uploads in order and answers the lines since a time', async () => {
    const storage = memoryStorage();
    await api(storage, 'PUT', '/api/diagnostics', { lines: [line(1, 100), line(2, 200)] });
    await api(storage, 'PUT', '/api/diagnostics', { lines: [line(3, 300)] });
    expect((await api(storage, 'GET', '/api/diagnostics')).body.lines.map((each: { seq: number }) => each.seq)).toEqual([1, 2, 3]);
    expect((await api(storage, 'GET', '/api/diagnostics?since=200')).body.lines.map((each: { seq: number }) => each.seq)).toEqual([2, 3]);
  });

  it('drops the oldest lines past DIAGNOSTICS_KEEP', async () => {
    const storage = memoryStorage();
    const long = 'x'.repeat(DIAGNOSTIC_TEXT_LIMIT);
    const lineSize = JSON.stringify(line(1, 1, long)).length + 1;
    const total = Math.ceil(DIAGNOSTICS_KEEP / lineSize) + 50;
    for (let start = 0; start < total; start += DIAGNOSTICS_PER_UPLOAD) {
      const lines = Array.from({ length: Math.min(DIAGNOSTICS_PER_UPLOAD, total - start) }, (_, index) => line(start + index + 1, start + index + 1, long));
      expect((await api(storage, 'PUT', '/api/diagnostics', { lines })).status).toBe(200);
    }
    const kept: Array<{ seq: number }> = (await api(storage, 'GET', '/api/diagnostics')).body.lines;
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(DIAGNOSTICS_KEEP);
    expect(kept.at(-1)?.seq).toBe(total);
    expect(kept[0].seq).toBeGreaterThan(50);
  });

  it('refuses a line with an unknown tag, a long text or too many lines, and stores nothing', async () => {
    const storage = memoryStorage();
    expect((await api(storage, 'PUT', '/api/diagnostics', { lines: [{ ...line(1, 1), tag: 'secret' }] })).status).toBe(400);
    expect((await api(storage, 'PUT', '/api/diagnostics', { lines: [line(1, 1, 'x'.repeat(DIAGNOSTIC_TEXT_LIMIT + 1))] })).status).toBe(400);
    expect((await api(storage, 'PUT', '/api/diagnostics', { lines: Array.from({ length: DIAGNOSTICS_PER_UPLOAD + 1 }, (_, index) => line(index, index)) })).status).toBe(400);
    expect((await api(storage, 'GET', '/api/diagnostics')).body.lines).toEqual([]);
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

  it('adds the catalogue icons of the phone, and answers the plain pack when the catalogue fails', async () => {
    const storage = await stored();
    await api(storage, 'PUT', '/api/apps', { apps: [{ label: 'More', packageName: 'com.more' }, { label: 'Chat', packageName: 'com.chat' }] });
    const site = (shard: () => Response): typeof fetch => async input => (String(input) === PACK_URL ? Response.json({ ...pack, catalog: { path: 'more', shards: 1 } }) : shard());
    const ask = (fake: typeof fetch) => api(storage, 'GET', '/api/icon-pack/florb%3Apaper', undefined, 2_000, fake);
    expect(Object.keys((await ask(site(() => Response.json({ 'com.more': pack.icons['com.chat'], 'com.other': pack.icons['com.chat'] })))).body.icons).sort()).toEqual(['com.chat', 'com.more']);
    expect(Object.keys((await ask(site(() => new Response('', { status: 404 })))).body.icons)).toEqual(['com.chat']);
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

  it('hands the session to Florb only, for a sign-in that Florb started (docs/remote.md "Sign-in")', async () => {
    const token = await accessToken();
    const state = '0123456789abcdef0123456789abcdef';
    const response = await get(`/phone?state=${state}`, token);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(await response.text()).toContain(
      `href="intent://session?state=${state}#Intent;scheme=florb;package=com.yardenzamir.florb;S.session=${token};end"`,
    );
  });

  it('shows no session without a valid state, to a script, or without a login', async () => {
    const token = await accessToken();
    const state = '0123456789abcdef0123456789abcdef';
    for (const path of ['/phone', '/phone?state=', `/phone?state=${state}"><script>`, `/phone?state=${state};package=evil`]) {
      const response = await get(path, token);
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain(token);
    }
    const script = new Request(`https://florb-sync.example.com/phone?state=${state}`, { headers: { 'cf-access-jwt-assertion': token, 'sec-fetch-dest': 'empty' } });
    expect((await worker.fetch(script, env())).status).toBe(400);
    expect((await get(`/phone?state=${state}`, null)).status).toBe(401);
  });

  it('refuses a socket, a write and a page of another site, and takes the phone, the editor and the CLI (RC26)', async () => {
    const token = await accessToken();
    const send = async (path: string, method: string, origin: string | null) =>
      (await worker.fetch(new Request(`https://florb-sync.example.com${path}`, { method, headers: { 'cf-access-jwt-assertion': token, ...(origin === null ? {} : { origin }) } }), env())).status;
    const writes = ['config', 'apps', 'widgets', 'diagnostics'].map(name => [`/api/${name}`, 'PUT']);
    for (const [path, method] of [['/api/live?client=editor', 'GET'], ...writes]) {
      for (const origin of ['https://evil.example', 'https://florb.example.com', 'http://florb-sync.example.com', 'null']) {
        expect([path, origin, await send(path, method, origin)]).toEqual([path, origin, 403]);
      }
      expect(await send(path, method, 'https://florb-sync.example.com')).toBe(200);
      expect(await send(path, method, null)).toBe(200);
    }
    expect((await get('/editor/', token)).headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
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

describe('live sockets (docs/remote.md RC22 to RC25)', () => {
  type FakeSocket = LiveSocket & { readyState: number; readonly sent: string[]; attachment: unknown };

  function fakeSocket(): FakeSocket {
    return {
      readyState: 1,
      sent: [],
      attachment: null,
      send(message) {
        if (this.readyState !== 1) {
          throw new Error('The socket is closed');
        }
        this.sent.push(message);
      },
      serializeAttachment(value) {
        this.attachment = structuredClone(value);
      },
      deserializeAttachment() {
        return this.attachment;
      },
    };
  }

  /** The hibernation part of a Durable Object state. `pings` stands in for the auto-response timestamps. */
  function fakeState() {
    const tags = new Map<FakeSocket, string[]>();
    const pings = new Map<FakeSocket, Date>();
    const state: LiveState<FakeSocket> = {
      acceptWebSocket: (socket, socketTags) => {
        tags.set(socket, socketTags);
      },
      getWebSockets: () => [...tags.keys()],
      getTags: socket => tags.get(socket) ?? [],
      getWebSocketAutoResponseTimestamp: socket => pings.get(socket) ?? null,
    };
    return { state, pings };
  }

  const last = (socket: FakeSocket): Status => parseStatus(JSON.parse(socket.sent.at(-1) ?? 'null'));
  const write = (baseRevision: number, label: string, editedAt: number) => ({ baseRevision, editedAt, client: 'editor', config: layout(label) });

  it('sends the status to a new socket and tells the open sockets, each with its own identity', async () => {
    const storage = memoryStorage();
    const { state } = fakeState();
    const phone = fakeSocket();
    const editor = fakeSocket();
    await acceptLive(state, storage, phone, { identity: 'phone@example.com', client: 'phone' }, 1_000);
    expect(last(phone)).toMatchObject({ identity: 'phone@example.com', revision: 0, live: ['phone'], lastSeen: { phone: 1_000 } });
    await acceptLive(state, storage, editor, { identity: 'me@example.com', client: 'editor' }, 2_000);
    expect(last(editor)).toMatchObject({ identity: 'me@example.com', live: ['editor', 'phone'] });
    expect(last(phone)).toMatchObject({ identity: 'phone@example.com', live: ['editor', 'phone'] });
  });

  it('sends the new revision after an accepted write, and nothing for a write that changes nothing', async () => {
    const storage = memoryStorage();
    const { state } = fakeState();
    const phone = fakeSocket();
    const editor = fakeSocket();
    await acceptLive(state, storage, phone, { identity: 'dev@example.com', client: 'phone' }, 1_000);
    await acceptLive(state, storage, editor, { identity: 'dev@example.com', client: 'editor' }, 1_000);
    const live = liveOf(state, 2_000);
    await api(storage, 'PUT', '/api/config', write(0, 'a', 1), 2_000, noFetch, live, 'editor');
    // The writer gets the same status as the others: a revision that it has already, never a conflict.
    expect(last(phone)).toMatchObject({ revision: 1, by: 'editor (dev@example.com)' });
    expect(last(editor)).toMatchObject({ revision: 1 });
    const count = phone.sent.length;
    await api(storage, 'PUT', '/api/config', write(1, 'a', 2), 3_000, noFetch, live);
    await api(storage, 'PUT', '/api/config', write(0, 'b', 0), 3_000, noFetch, live);
    await api(storage, 'PUT', '/api/diagnostics', { lines: [{ seq: 1, t: 1, tag: 'icons', text: 'x' }] }, 3_000, noFetch, live);
    await api(storage, 'GET', '/api/config', undefined, 3_000, noFetch, live);
    expect(phone.sent).toHaveLength(count);
    await api(storage, 'PUT', '/api/apps', { apps: [{ label: 'Chat', packageName: 'com.chat' }] }, 4_000, noFetch, live, 'phone');
    expect(last(editor)).toMatchObject({ revision: 1, appsUploadedAt: 4_000 });
    await api(storage, 'PUT', '/api/widgets', { providers: [], panes: {} }, 5_000, noFetch, live, 'phone');
    expect(last(editor)).toMatchObject({ widgetsUploadedAt: 5_000 });
  });

  it('skips a socket that closed, and still sends to the others', async () => {
    const storage = memoryStorage();
    const { state } = fakeState();
    const gone = fakeSocket();
    const open = fakeSocket();
    await acceptLive(state, storage, gone, { identity: 'dev@example.com', client: 'phone' }, 1_000);
    await acceptLive(state, storage, open, { identity: 'dev@example.com', client: 'editor' }, 1_000);
    gone.readyState = 3;
    await api(storage, 'PUT', '/api/config', write(0, 'a', 1), 2_000, noFetch, liveOf(state, 2_000));
    expect(last(open)).toMatchObject({ revision: 1, live: ['editor'] });
  });

  it('writes "last seen" of a call at most once a minute, and answers the exact time', async () => {
    const puts: string[] = [];
    const inner = memoryStorage();
    const storage: Storage = {
      ...inner,
      put: async (key, value) => {
        puts.push(key);
        await inner.put(key, value);
      },
    };
    await api(storage, 'GET', '/api/status', undefined, 1_000);
    await api(storage, 'GET', '/api/status', undefined, 1_000 + SEEN_WRITE_MS - 1);
    expect(puts.filter(key => key === 'seen')).toHaveLength(1);
    const status = await api(storage, 'GET', '/api/status', undefined, 1_000 + SEEN_WRITE_MS);
    expect(puts.filter(key => key === 'seen')).toHaveLength(2);
    expect(status.body.lastSeen.agent).toBe(1_000 + SEEN_WRITE_MS);
  });

  it('shows the last ping of an open socket without a write, and stores it when the socket closes', async () => {
    const puts: string[] = [];
    const inner = memoryStorage();
    const storage: Storage = {
      ...inner,
      put: async (key, value) => {
        puts.push(key);
        await inner.put(key, value);
      },
    };
    const { state, pings } = fakeState();
    const phone = fakeSocket();
    const editor = fakeSocket();
    await acceptLive(state, storage, phone, { identity: 'dev@example.com', client: 'phone' }, 1_000);
    await acceptLive(state, storage, editor, { identity: 'dev@example.com', client: 'editor' }, 1_000);
    pings.set(phone, new Date(40_000));
    const status = await api(storage, 'GET', '/api/status', undefined, 50_000, noFetch, liveOf(state, 50_000), 'Not a client name');
    expect(status.body).toMatchObject({ lastSeen: { phone: 40_000 }, live: ['editor', 'phone'] });
    expect(puts).not.toContain('seen');

    phone.readyState = 3;
    await closeLive(state, storage, phone, 60_000);
    expect(await inner.get('seen')).toEqual({ phone: 40_000 });
    expect(last(editor)).toMatchObject({ live: ['editor'], lastSeen: { phone: 40_000 } });
  });

  describe('the Durable Object', () => {
    const pairs: Array<{ request: string; response: string }> = [];
    beforeAll(() => {
      (globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair = class {
        constructor(request: string, response: string) {
          pairs.push({ request, response });
        }
      };
    });
    afterAll(() => {
      delete (globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair;
    });

    function store() {
      const { state } = fakeState();
      return new FlorbStore({ ...state, storage: memoryStorage(), setWebSocketAutoResponse: () => undefined } as unknown as ConstructorParameters<typeof FlorbStore>[0]);
    }

    const live = (headers: Record<string, string>, query = '?client=phone') =>
      new Request(`https://florb-sync.example.com/api/live${query}`, { headers: { 'x-florb-identity': 'dev@example.com', ...headers } });

    it('answers the ping without waking up', () => {
      store();
      expect(pairs.at(-1)).toEqual({ request: LIVE_PING, response: LIVE_PONG });
    });

    it('takes only a WebSocket with a client name on the live path', async () => {
      const object = store();
      expect((await object.fetch(live({}))).status).toBe(426);
      expect((await object.fetch(live({ upgrade: 'websocket' }, '?client=Phone!'))).status).toBe(400);
      expect((await object.fetch(live({ upgrade: 'websocket' }, ''))).status).toBe(400);
    });

    it('closes a socket that sends more than the ping', async () => {
      const close = jest.fn();
      await store().webSocketMessage({ ...fakeSocket(), close });
      expect(close).toHaveBeenCalledWith(1003, expect.any(String));
    });
  });
});
