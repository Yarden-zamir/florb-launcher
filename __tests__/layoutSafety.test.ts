/**
 * @jest-environment node
 *
 * Whatever the sync does, no layout gets lost (docs/remote.md RC3, RC4, RC7, RC9; README R89): the sync step of the phone
 * (src/remote/sync.ts) against the real server API (server/api.ts), both in memory. The phone here copies a layout before
 * it replaces it, like LayoutOwner (LayoutOwnerTest.kt, LayoutCopiesTest.kt check that part).
 */
import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { chooseOnline, choosePhone, layoutKey, syncConfig, type LocalSide, type RemoteCalls, type SyncState, type WriteReply } from '../src/remote/sync';
import { HISTORY_LIMIT, sameConfig, type Kept, type Stored, type WriteRequest } from '../src/remote/protocol';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { handleApi, type KeptSummary, type Storage } from '../server/api';

const DAY = 86_400_000;
const DEC_12 = Date.UTC(2026, 11, 12, 22, 32);
const DEC_18 = Date.UTC(2026, 11, 18);
const NOW = Date.UTC(2026, 11, 29);

function layout(label: string): Config {
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home')],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [{ id: label, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: label } }] } } },
  };
}

function createServer() {
  const data = new Map<string, unknown>();
  const storage: Storage = {
    get: async <T>(key: string) => data.get(key) as T | undefined,
    put: async (key, value) => {
      data.set(key, value);
    },
    delete: async key => data.delete(key),
  };
  let ids = 0;
  const api = async <T>(method: string, path: string, body?: unknown, now = NOW): Promise<T> => {
    const request = new Request(`https://sync.example${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const response = await handleApi(storage, request, { identity: { name: 'test' }, now, newId: () => `kept-${(ids += 1)}`, fetch, live: { seen: () => ({}), send: () => undefined } });
    const answer = (await response.json()) as T;
    if (response.status !== 200 && response.status !== 409) {
      throw new Error(JSON.stringify(answer));
    }
    return answer;
  };
  const write = (client: string, config: Config, editedAt: number, baseRevision: number) =>
    api<WriteReply>('PUT', '/api/config', { client, config, editedAt, baseRevision } satisfies WriteRequest, editedAt);
  const current = async () => (await api<{ current: Stored | null }>('GET', '/api/config')).current;
  const history = async () => (await api<{ history: KeptSummary[] }>('GET', '/api/history')).history;
  const kept = async () => Promise.all((await history()).map(async ({ id }) => (await api<{ kept: Kept }>('GET', `/api/history/${id}`)).kept));
  /** The kept version with the layout `label`, as `florb-remote.mjs kept <id>` prints it. */
  const keptLayout = async (label: string) => (await kept()).find(version => sameConfig(version.config, layout(label)));
  const calls: RemoteCalls = {
    getConfig: current,
    putConfig: body => api('PUT', '/api/config', body),
    putApps: async () => undefined,
    putWidgets: async () => undefined,
    putDiagnostics: async () => undefined,
  };
  return { write, current, history, kept, keptLayout, calls };
}

/** The server at the state of 2026-12: the phone synced on 12 Dec, an agent wrote on 18 Dec. */
async function decemberServer() {
  const server = createServer();
  await server.write('phone', layout('synced'), DEC_12, 0);
  await server.write('agent', layout('agent'), DEC_18, 1);
  return server;
}

type Server = Awaited<ReturnType<typeof decemberServer>>;

/** The app stopped, or the network went away. */
class Cut extends Error {}

/** What the phone has on its disk, and one step of its loop (src/remote/runtime.ts). */
function createPhone(server: Server, label: string, state: Partial<SyncState>) {
  const disk = { layout: layout(label), copies: [] as Config[], edited: [] as boolean[], state: { syncedRevision: 1, dirty: false, editedAt: DEC_12, syncedKey: '', ...state } as SyncState };
  let generation = 1;
  /** Steps until the cut: each call has one before the server gets it and one before the phone gets the answer. */
  let left = Infinity;
  const step = () => {
    left -= 1;
    if (left < 0) {
      throw new Cut();
    }
  };
  const through = <A extends unknown[], T>(run: (...args: A) => Promise<T>) => async (...args: A) => {
    step();
    const answer = await run(...args);
    step();
    return answer;
  };
  const remote: RemoteCalls = { ...server.calls, getConfig: through(server.calls.getConfig), putConfig: through(server.calls.putConfig) };
  const side: LocalSide = {
    read: () => ({ config: disk.layout, generation }),
    apply: through(async (config, base, edited) => {
      if (base !== generation) {
        return 'changed';
      }
      disk.copies.push(disk.layout);
      disk.edited.push(edited);
      step();
      disk.layout = config;
      generation += 1;
      return 'stored';
    }),
    state: () => disk.state,
  };
  return {
    disk,
    side,
    remote,
    /** A page wrote the layout, and the app stopped before JavaScript marked it. */
    pageWrite: (next: string) => {
      disk.layout = layout(next);
      generation += 1;
    },
    cutAfter: (steps: number) => {
      left = steps;
    },
    /** One sync, with the choice of the person when the phone asks. Answers what the sync did. */
    sync: async (choice: 'phone' | 'online' = 'phone', whileOpen: () => Promise<void> | void = () => undefined) => {
      const first = await syncConfig(remote, side);
      step();
      disk.state = first.state;
      if (first.result.kind !== 'choose') {
        return first.result.kind;
      }
      await whileOpen();
      disk.state = choice === 'phone' ? choosePhone(first.result.online, NOW) : await chooseOnline(side, first.result.online);
      step();
      disk.state = (await syncConfig(remote, side)).state;
      return first.result.kind;
    },
  };
}

/** The layout `label` is on the phone, also as an earlier layout, current on the server, or in its history. */
async function exists(label: string, server: Server, phone: ReturnType<typeof createPhone>): Promise<boolean> {
  const current = await server.current();
  return [phone.disk.layout, ...phone.disk.copies].some(config => sameConfig(config, layout(label))) || (current !== null && sameConfig(current.config, layout(label))) || (await server.keptLayout(label)) !== undefined;
}

describe('a phone of 4.1 to 4.4 updates and meets the agent layout of 18 Dec', () => {
  // `syncedKey` is '' in every state of an older version. Its `dirty` can be wrong.
  const states = [0, 1].flatMap(syncedRevision => [true, false].flatMap(dirty => [0, DEC_12 + DAY, DEC_18 + DAY].map(editedAt => ({ syncedRevision, dirty, editedAt }))));
  const cases = states.flatMap(state => (['phone', 'online'] as const).map(choice => ({ ...state, choice })));

  it.each(cases)('keeps the phone layout and the agent layout: revision $syncedRevision, dirty $dirty, edited $editedAt, picks $choice', async ({ choice, ...state }) => {
    // First without a cut, then with a cut after each step until a sync runs through. After each cut the phone starts again.
    for (let steps = -1, cut = true; cut; steps += 1) {
      const server = await decemberServer();
      const phone = createPhone(server, 'phone', state);
      phone.cutAfter(steps === -1 ? Infinity : steps);
      cut = steps === -1;
      await phone.sync(choice).catch(error => {
        if (!(error instanceof Cut)) {
          throw error;
        }
        cut = true;
      });
      expect(await exists('phone', server, phone)).toBe(true);
      expect(await exists('agent', server, phone)).toBe(true);
      phone.cutAfter(Infinity);
      await phone.sync(choice);
      await phone.sync(choice);
      expect(await exists('phone', server, phone)).toBe(true);
      expect(await exists('agent', server, phone)).toBe(true);
      // Both sides agree in the end.
      expect(sameConfig(phone.disk.layout, ((await server.current()) as Stored).config)).toBe(true);
      expect(phone.disk.state).toMatchObject({ dirty: false, syncedKey: layoutKey(phone.disk.layout) });
      // "Use the online layout" never makes the phone layout the online one, whatever got cut (finding 4).
      if (state.syncedRevision === 0) {
        expect(sameConfig(phone.disk.layout, layout(choice === 'phone' ? 'phone' : 'agent'))).toBe(true);
      }
    }
  });

  it('keeps the copy on the phone when the history drops the version', async () => {
    const server = await decemberServer();
    const phone = createPhone(server, 'phone', { dirty: true, editedAt: DEC_12 + DAY });
    await phone.sync();
    for (let count = 0; count <= HISTORY_LIMIT; count += 1) {
      await server.write('another', layout(`lost-${count}`), 0, 0);
    }
    expect(await server.keptLayout('phone')).toBeUndefined();
    expect(await exists('phone', server, phone)).toBe(true);
  });
});

describe('the conflict of the phone with a later agent write', () => {
  it('the agent wins; the phone layout is in the history and restores', async () => {
    const server = await decemberServer();
    const phone = createPhone(server, 'phone', { dirty: true, editedAt: DEC_12 + DAY });
    expect(await phone.sync()).toBe('lost-conflict');
    expect(sameConfig(phone.disk.layout, layout('agent'))).toBe(true);
    const kept = (await server.keptLayout('phone')) as Kept;
    expect(kept).toMatchObject({ reason: 'conflict-lost', revision: 1, editedAt: DEC_12 + DAY });
    // `florb-remote.mjs restore <id>`, and the phone takes it.
    expect((await server.write('agent', kept.config, NOW, 2)).outcome).toBe('accepted');
    expect(await phone.sync()).toBe('pulled');
    expect(sameConfig(phone.disk.layout, layout('phone'))).toBe(true);
  });

  it('a phone edit after the agent wins, and the agent layout is in the history', async () => {
    const server = await decemberServer();
    expect(await createPhone(server, 'phone', { dirty: true, editedAt: DEC_18 + DAY }).sync()).toBe('pushed');
    expect(await server.keptLayout('agent')).toMatchObject({ reason: 'conflict-replaced' });
  });

  it('a lost phone layout stays in the history after more normal saves than it holds', async () => {
    const server = await decemberServer();
    await createPhone(server, 'phone', { dirty: true, editedAt: DEC_12 + DAY }).sync();
    for (let count = 0; count < HISTORY_LIMIT + 5; count += 1) {
      await server.write('phone', layout(`move-${count}`), DEC_18 + DAY + count, 2 + count);
    }
    expect(await server.keptLayout('phone')).toBeDefined();
    expect((await server.history()).filter(entry => entry.reason === 'replaced')).toHaveLength(HISTORY_LIMIT);
  });
});

describe('an edit that never reached the sync state', () => {
  it('goes up when nothing else changed, and to the history when another client wrote', async () => {
    const server = await decemberServer();
    const phone = createPhone(server, 'agent', { syncedRevision: 2, syncedKey: layoutKey(layout('agent')) });
    expect(await phone.sync()).toBe('up-to-date');
    phone.pageWrite('unmarked');
    expect(await phone.sync()).toBe('pushed');
    expect(((await server.current()) as Stored).config).toEqual(layout('unmarked'));

    phone.pageWrite('unmarked-2');
    await server.write('agent', layout('agent-2'), NOW, 3);
    expect(await phone.sync()).toBe('lost-conflict');
    expect(await server.keptLayout('unmarked-2')).toMatchObject({ reason: 'conflict-lost' });
  });

  it('a clean phone still takes a new version without a copy', async () => {
    const server = await decemberServer();
    const phone = createPhone(server, 'synced', { syncedKey: layoutKey(layout('synced')) });
    expect(await phone.sync()).toBe('pulled');
    expect(await server.history()).toHaveLength(1);
  });
});

describe('the copy on the phone', () => {
  it('tells an update from a layout that only the phone had, so updates never push that one out', async () => {
    const server = await decemberServer();
    const clean = createPhone(server, 'synced', { syncedKey: layoutKey(layout('synced')) });
    await clean.sync();
    const lost = createPhone(server, 'phone', { dirty: true });
    await lost.sync();
    const linked = createPhone(server, 'phone', { syncedRevision: 0 });
    await linked.sync('online');
    expect([clean.disk.edited, lost.disk.edited, linked.disk.edited]).toEqual([[false], [true], [true]]);
  });
});

describe('changes while the choice of the first link is open', () => {
  it.each(['phone', 'online'] as const)('keeps every layout, picks %s', async choice => {
    const server = await decemberServer();
    const phone = createPhone(server, 'phone', { syncedRevision: 0 });
    await phone.sync(choice, async () => {
      phone.pageWrite('moved');
      await server.write('editor', layout('editor'), NOW - 1, 2);
    });
    expect(await exists('moved', server, phone)).toBe(true);
    expect(await exists('editor', server, phone)).toBe(true);
    // The online layout that the person saw first, then the newer one of the editor.
    await phone.sync(choice);
    expect(sameConfig(phone.disk.layout, layout(choice === 'phone' ? 'moved' : 'editor'))).toBe(true);
  });

  it('a change during the write stays on the phone, and the person picks again', async () => {
    const server = await decemberServer();
    const phone = createPhone(server, 'phone', { syncedRevision: 0 });
    const { apply } = phone.side;
    phone.side.apply = (config, base, edited) => {
      phone.pageWrite('moved');
      return apply(config, base, edited);
    };
    await expect(phone.sync('online')).rejects.toThrow('Pick a layout again');
    expect(phone.disk.layout).toEqual(layout('moved'));
  });
});
