import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { DIAGNOSTICS_PER_UPLOAD, decideWrite, HISTORY_LIMIT, addToHistory, parseWriteRequest, InvalidMessageError, type KeptReason, type Stored, type WriteRequest } from '../src/remote/protocol';
import { appsKey, checkServer, chooseOnline, choosePhone, layoutKey, syncApps, syncConfig, syncDiagnostics, type LocalSide, type RemoteCalls, type SyncState } from '../src/remote/sync';

function layout(label: string): Config {
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home')],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [{ id: label, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: label } }] } } },
  };
}

function stored(revision: number, label: string, editedAt: number): Stored {
  return { revision, config: layout(label), editedAt, savedAt: editedAt, by: 'test' };
}

const context = { now: 10_000, identity: 'dev@example.com', keptId: 'k1' };

function write(baseRevision: number, label: string, editedAt: number): WriteRequest {
  return { baseRevision, editedAt, client: 'phone', config: layout(label) };
}

describe('conflict rule', () => {
  it('accepts the first write as revision 1', () => {
    const outcome = decideWrite(null, write(0, 'a', 5), context);
    expect(outcome.kind).toBe('accepted');
    expect(outcome.current.revision).toBe(1);
  });

  it('accepts a write from the current revision and keeps the replaced version', () => {
    const outcome = decideWrite(stored(3, 'a', 1), write(3, 'b', 2), context);
    expect(outcome).toMatchObject({ kind: 'accepted', current: { revision: 4 }, kept: { revision: 3, reason: 'replaced' } });
  });

  it('lets the later edit win a conflict and keeps the other version', () => {
    const newer = decideWrite(stored(3, 'a', 100), write(2, 'b', 200), context);
    expect(newer).toMatchObject({ kind: 'accepted', current: { revision: 4 }, kept: { revision: 3, reason: 'conflict-replaced' } });

    const older = decideWrite(stored(3, 'a', 100), write(2, 'b', 50), context);
    expect(older.kind).toBe('rejected');
    expect(older.current.revision).toBe(3);
    expect(older).toMatchObject({ kept: { reason: 'conflict-lost', revision: 2 } });
    expect(older.kind === 'rejected' && older.kept.config).toEqual(layout('b'));
  });

  it('counts an edit time in the future as now', () => {
    const outcome = decideWrite(stored(3, 'a', context.now), write(2, 'b', context.now + 1_000_000), context);
    expect(outcome.current.editedAt).toBe(context.now);
  });

  it('changes nothing for the same configuration, also from an old revision', () => {
    expect(decideWrite(stored(3, 'a', 100), write(1, 'a', 1), context)).toMatchObject({ kind: 'unchanged', current: { revision: 3 } });
  });

  it('replaces a stored layout from older rules (version 1) instead of failing', () => {
    const old = { ...stored(10, 'a', 100), config: { version: 1, pages: [], settings: {} } as unknown as Config };
    expect(decideWrite(old, write(10, 'a', 200), context)).toMatchObject({ kind: 'accepted', current: { revision: 11 }, kept: { reason: 'replaced' } });
  });

  it('keeps at most HISTORY_LIMIT versions, newest first', () => {
    const history = Array.from({ length: HISTORY_LIMIT + 5 }, (_, id) => ({ id, reason: 'replaced' as KeptReason })).reduce<{ id: number; reason: KeptReason }[]>((list, item) => addToHistory(list, item), []);
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0].id).toBe(HISTORY_LIMIT + 4);
  });

  it('refuses a write whose configuration fails the launcher validator', () => {
    const broken = { ...layout('a'), panes: [] };
    expect(() => parseWriteRequest({ baseRevision: 0, editedAt: 1, client: 'agent', config: broken })).toThrow(InvalidMessageError);
  });
});

/** A server and a phone in memory. The server uses the real conflict rule. */
function world(server: Stored | null, phone: Config | null, state: Omit<SyncState, 'syncedKey'>) {
  let current = server;
  let local = phone;
  // In step with the server but for an edit that `dirty` names. __tests__/layoutSafety.test.ts has the other cases.
  let live: SyncState = { ...state, syncedKey: phone === null ? '' : layoutKey(phone) };
  /** The native generation of the phone layout (README R88). */
  let generation = 1;
  const calls: string[] = [];
  const remote: RemoteCalls = {
    async getConfig() {
      calls.push('get');
      return current;
    },
    async putConfig(request) {
      calls.push('put');
      const outcome = decideWrite(current, request, { ...context, now: 1_000 });
      if (outcome.kind === 'accepted') {
        current = outcome.current;
      }
      return { outcome: outcome.kind, current: outcome.current };
    },
    async putApps() {
      calls.push('apps');
    },
    async putWidgets() {
      calls.push('widgets');
    },
    async putDiagnostics() {
      calls.push('diagnostics');
    },
  };
  const side: LocalSide = {
    read: () => ({ config: local, generation }),
    apply: async (config, base) => {
      if (base !== generation) {
        return 'changed';
      }
      local = config;
      generation += 1;
      return 'stored';
    },
    state: () => live,
  };
  return {
    remote,
    side,
    calls,
    server: () => current,
    /** Another client writes between two calls of the phone. */
    setServer: (next: Stored) => {
      current = next;
    },
    phone: () => local,
    edit: (config: Config, at: number) => {
      local = config;
      generation += 1;
      live = { ...live, dirty: true, editedAt: at };
    },
    /** A page write on the phone whose event has not reached JavaScript yet: the layout changed, the state not. */
    pageWrite: (config: Config) => {
      local = config;
      generation += 1;
    },
  };
}

describe('phone sync step', () => {
  it('uploads the layout to an empty server', async () => {
    const w = world(null, layout('phone'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'pushed', revision: 1 });
    expect(state).toMatchObject({ syncedRevision: 1, dirty: false });
    expect(w.server()?.config).toEqual(layout('phone'));
  });

  it('takes a newer server revision when the phone has no changes', async () => {
    const w = world(stored(5, 'agent', 500), layout('phone'), { syncedRevision: 4, dirty: false, editedAt: 10 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result.kind).toBe('pulled');
    expect(state.syncedRevision).toBe(5);
    expect(w.phone()).toEqual(layout('agent'));
  });

  it('replaces a local layout that the phone cannot read with the server layout, and pushes nothing', async () => {
    const w = world(stored(5, 'agent', 500), null, { syncedRevision: 3, dirty: true, editedAt: 10 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'pulled', revision: 5 });
    expect(state).toMatchObject({ syncedRevision: 5, dirty: false });
    expect(w.phone()).toEqual(layout('agent'));
    expect(w.calls).toEqual(['get']);
    const empty = world(null, null, { syncedRevision: 0, dirty: false, editedAt: 0 });
    expect((await syncConfig(empty.remote, empty.side)).result).toEqual({ kind: 'no-local-config' });
  });

  it('sends a local change from the current revision', async () => {
    const w = world(stored(5, 'old', 500), layout('phone'), { syncedRevision: 5, dirty: true, editedAt: 600 });
    const { state } = await syncConfig(w.remote, w.side);
    expect(state).toMatchObject({ syncedRevision: 6, dirty: false });
    expect(w.server()?.config).toEqual(layout('phone'));
  });

  it('applies the server version when the phone loses a conflict', async () => {
    const w = world(stored(6, 'agent', 900), layout('phone'), { syncedRevision: 5, dirty: true, editedAt: 800 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'lost-conflict', revision: 6 });
    expect(state).toMatchObject({ syncedRevision: 6, dirty: false });
    expect(w.phone()).toEqual(layout('agent'));
  });

  it('wins a conflict with a later local edit', async () => {
    const w = world(stored(6, 'agent', 700), layout('phone'), { syncedRevision: 5, dirty: true, editedAt: 800 });
    await syncConfig(w.remote, w.side);
    expect(w.server()).toMatchObject({ revision: 7, config: layout('phone') });
  });

  it('keeps a change that the user makes during the call dirty', async () => {
    const w = world(stored(5, 'old', 500), layout('phone'), { syncedRevision: 5, dirty: true, editedAt: 600 });
    const put = w.remote.putConfig;
    w.remote.putConfig = async request => {
      const reply = await put(request);
      w.edit(layout('newer'), 650);
      return reply;
    };
    const { state } = await syncConfig(w.remote, w.side);
    expect(state).toMatchObject({ syncedRevision: 6, dirty: true, editedAt: 650 });
  });

  it('does not pull over a change that the user makes during the call', async () => {
    const w = world(stored(6, 'agent', 500), layout('phone'), { syncedRevision: 5, dirty: false, editedAt: 10 });
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.edit(layout('newer'), 20);
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result.kind).toBe('up-to-date');
    expect(state.dirty).toBe(true);
    expect(w.phone()).toEqual(layout('newer'));
  });

  it('leaves the layout as it is when the launcher refuses the server version', async () => {
    const w = world(stored(6, 'agent', 500), layout('phone'), { syncedRevision: 5, dirty: false, editedAt: 10 });
    w.side.apply = async () => {
      throw new Error('refused');
    };
    await expect(syncConfig(w.remote, w.side)).rejects.toThrow('refused');
    expect(w.phone()).toEqual(layout('phone'));
  });

  it('does not pull over a page write that comes between the read and the write of the server layout (README R88)', async () => {
    const w = world(stored(6, 'agent', 500), layout('phone'), { syncedRevision: 5, dirty: false, editedAt: 10 });
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.pageWrite(layout('moved'));
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'up-to-date', revision: 5 });
    expect(state).toMatchObject({ syncedRevision: 5, dirty: true });
    expect(w.phone()).toEqual(layout('moved'));
  });

  it('keeps a page write that comes during a lost conflict, and sends it next', async () => {
    const w = world(stored(6, 'agent', 900), layout('phone'), { syncedRevision: 5, dirty: true, editedAt: 800 });
    const put = w.remote.putConfig;
    w.remote.putConfig = async request => {
      const reply = await put(request);
      w.pageWrite(layout('moved'));
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'lost-conflict', revision: 6 });
    expect(state).toMatchObject({ syncedRevision: 6, dirty: true });
    expect(w.phone()).toEqual(layout('moved'));
  });

  it('keeps a layout that the phone made while it took the server layout for an unreadable one', async () => {
    const w = world(stored(5, 'agent', 500), null, { syncedRevision: 3, dirty: false, editedAt: 10 });
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.pageWrite(layout('seed'));
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'up-to-date', revision: 3 });
    expect(state).toMatchObject({ syncedRevision: 3, dirty: true });
    expect(w.phone()).toEqual(layout('seed'));
  });
});

describe('first link', () => {
  it('asks the user when the server has another layout, and changes nothing', async () => {
    const w = world(stored(4, 'online', 400), layout('phone'), { syncedRevision: 0, dirty: true, editedAt: 900 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toMatchObject({ kind: 'choose', online: { revision: 4 } });
    expect(state).toMatchObject({ syncedRevision: 0, dirty: true, editedAt: 900 });
    expect(w.calls).toEqual(['get']);
    expect(w.phone()).toEqual(layout('phone'));
  });

  it('links without a question when both layouts are the same', async () => {
    const w = world(stored(4, 'same', 400), layout('same'), { syncedRevision: 0, dirty: true, editedAt: 900 });
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'up-to-date', revision: 4 });
    expect(state).toMatchObject({ syncedRevision: 4, dirty: false });
  });

  it('"this phone" replaces the online layout, also when that layout has a later edit time', async () => {
    const online = stored(4, 'online', 5_000);
    const w = world(online, layout('phone'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const chosen = choosePhone(online, 100);
    const { state } = await syncConfig(w.remote, { ...w.side, state: () => chosen });
    expect(state).toMatchObject({ syncedRevision: 5, dirty: false });
    expect(w.server()?.config).toEqual(layout('phone'));
  });

  it('"online" stores the online layout and links to its revision', async () => {
    const online = stored(4, 'online', 400);
    const w = world(online, layout('phone'), { syncedRevision: 0, dirty: true, editedAt: 900 });
    expect(await chooseOnline(w.side, online)).toMatchObject({ syncedRevision: 4, dirty: false });
    expect(w.phone()).toEqual(layout('online'));
  });
});

describe('app list', () => {
  it('uploads only after the list changes', async () => {
    const w = world(null, layout('a'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const apps = [
      { label: 'Chat', packageName: 'com.chat' },
      { label: 'Abc', packageName: 'com.abc' },
    ];
    const key = await syncApps(w.remote, apps, '');
    expect(w.calls).toEqual(['apps']);
    await syncApps(w.remote, [...apps].reverse(), key);
    expect(w.calls).toEqual(['apps']);
    expect(appsKey([{ label: 'Chat 2', packageName: 'com.chat' }])).not.toBe(appsKey([{ label: 'Chat', packageName: 'com.chat' }]));
  });
});

describe('diagnostic log (docs/remote.md RC19)', () => {
  const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => ({ seq: from + index, t: from + index, tag: 'icons' as const, text: 'x' }));

  it('sends only the lines after the last sent one, in uploads of at most DIAGNOSTICS_PER_UPLOAD', async () => {
    const w = world(null, layout('a'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const log = lines(1, DIAGNOSTICS_PER_UPLOAD + 10);
    const read = async (after: number) => log.filter(line => line.seq > after);
    const sent = await syncDiagnostics(w.remote, read, 0);
    expect(sent).toBe(DIAGNOSTICS_PER_UPLOAD + 10);
    expect(w.calls).toEqual(['diagnostics', 'diagnostics']);
    expect(await syncDiagnostics(w.remote, read, sent)).toBe(sent);
    expect(w.calls).toEqual(['diagnostics', 'diagnostics']);
  });
});

describe('server address', () => {
  it('accepts https and a local test server only', () => {
    expect(checkServer(' https://florb-sync.example.com/ ')).toBe('https://florb-sync.example.com');
    expect(checkServer('http://localhost:8787')).toBe('http://localhost:8787');
    // The live socket sends this text as its Origin, and the server compares it with its own.
    for (const typed of ['HTTPS://Florb-Sync.Example.com', 'https://florb-sync.example.com:443/', 'https://florb-sync.example.com/editor/#x']) {
      expect(checkServer(typed)).toBe(new URL(typed).origin);
    }
    expect(checkServer('http://LOCALHOST:8787/editor/')).toBe('http://localhost:8787');
    expect(checkServer('https://example.com:8443')).toBe('https://example.com:8443');
    expect(checkServer('http://example.com')).toBeNull();
    expect(checkServer('https://')).toBeNull();
  });
});

describe('sync state of a step', () => {
  it('answers only the sync fields, so it never brings back other settings of an older moment', async () => {
    const w = world(stored(6, 'agent', 500), layout('phone'), { syncedRevision: 5, dirty: false, editedAt: 10 });
    const settings = { ...w.side.state(), enabled: true, server: 'https://old.example' };
    const { state } = await syncConfig(w.remote, { ...w.side, state: () => settings });
    expect(Object.keys(state).sort()).toEqual(['dirty', 'editedAt', 'syncedKey', 'syncedRevision']);
    const first = world(stored(4, 'online', 400), layout('phone'), { syncedRevision: 0, dirty: true, editedAt: 900 });
    const choose = await syncConfig(first.remote, { ...first.side, state: () => ({ ...first.side.state(), enabled: true }) as SyncState });
    expect(Object.keys(choose.state).sort()).toEqual(['dirty', 'editedAt', 'syncedKey', 'syncedRevision']);
  });

  it('first link: a rejected upload to a server that just got a newer layout is a lost conflict, not a push', async () => {
    const w = world(null, layout('phone'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.setServer(stored(1, 'editor', 500));
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'lost-conflict', revision: 1 });
    expect(state).toEqual({ syncedRevision: 1, dirty: false, editedAt: 0, syncedKey: layoutKey(layout('editor')) });
    // The phone shows what the server keeps, so both sides agree.
    expect(w.phone()).toEqual(layout('editor'));
  });

  it('a rejected upload to a server that lost its data and got a newer layout is a lost conflict too', async () => {
    const w = world(null, layout('phone'), { syncedRevision: 7, dirty: false, editedAt: 100 });
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.setServer(stored(1, 'editor', 500));
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'lost-conflict', revision: 1 });
    expect(state).toMatchObject({ syncedRevision: 1, dirty: false });
    expect(w.phone()).toEqual(layout('editor'));
  });

  it('a lost first upload keeps a change that the phone made during the call', async () => {
    const w = world(null, layout('phone'), { syncedRevision: 0, dirty: false, editedAt: 0 });
    const put = w.remote.putConfig;
    const get = w.remote.getConfig;
    w.remote.getConfig = async () => {
      const reply = await get();
      w.setServer(stored(1, 'editor', 500));
      return reply;
    };
    w.remote.putConfig = async request => {
      const reply = await put(request);
      w.edit(layout('newer'), 600);
      return reply;
    };
    const { state, result } = await syncConfig(w.remote, w.side);
    expect(result).toEqual({ kind: 'lost-conflict', revision: 1 });
    expect(state).toEqual({ syncedRevision: 1, dirty: true, editedAt: 600, syncedKey: layoutKey(layout('editor')) });
    expect(w.phone()).toEqual(layout('newer'));
  });
});
