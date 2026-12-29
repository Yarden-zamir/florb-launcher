/**
 * The HTTP API of the sync server. It runs inside one Durable Object, so requests run one at a time and each
 * read-decide-write below is atomic: Durable Object storage holds other requests while a storage call is open, and
 * this code awaits nothing else between the read and the write.
 */
import {
  addToHistory,
  decideWrite,
  InvalidMessageError,
  keepNewestDiagnostics,
  parseApps,
  parseDiagnostics,
  parseWidgets,
  type WidgetsUpload,
  type DiagnosticLine,
  parseWriteRequest,
  isClientName,
  type AppsReport,
  type Kept,
  type Status,
  type Stored,
} from '../src/remote/protocol';
import { isIconPackId, type FlorbPackId } from '../src/config';
import { downloadPack } from '../src/iconPack';
import type { Identity } from './access';

/** The part of Durable Object storage that the API uses. A Map-backed fake implements it in the tests. */
export type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
};

/** One line of `GET /api/history`. The full version is at `GET /api/history/<id>`. */
export type KeptSummary = Omit<Kept, 'config'>;

/** The open live sockets (server/live.ts `liveOf`, docs/remote.md RC22). */
export type Live = {
  /** The time of the last ping of each client with an open socket. */
  seen(): Readonly<Record<string, number>>;
  /** Sends a text to each open socket. `message` gets the identity of the socket. */
  send(message: (identity: string) => string): void;
};

/** A call writes "last seen" of its client only when the stored time is older than this (RC25). */
export const SEEN_WRITE_MS = 60_000;

/** Requests above this size are refused. A layout is a few tens of KB. */
export const BODY_LIMIT = 512 * 1024;

const KEYS = { current: 'current', history: 'history', apps: 'apps', widgets: 'widgets', seen: 'seen', diagnostics: 'diagnostics' } as const;

type Context = {
  readonly identity: Identity;
  readonly now: number;
  readonly newId: () => string;
  /** The fetch for icon pack downloads. The tests pass a fake. */
  readonly fetch: typeof fetch;
  readonly live: Live;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

function problem(status: number, error: string): Response {
  return json({ error }, status);
}

async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > BODY_LIMIT) {
    throw new BodyTooLargeError();
  }
  const raw = await request.text();
  if (raw.length > BODY_LIMIT) {
    throw new BodyTooLargeError();
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new InvalidMessageError('The body is not valid JSON');
  }
}

class BodyTooLargeError extends Error {}

/** The status without the identity of the reader. `seen` is the stored "last seen", maybe with the current call. */
async function readStatus(storage: Storage, live: Live, seen: Readonly<Record<string, number>>): Promise<Omit<Status, 'identity'>> {
  const current = (await storage.get<Stored>(KEYS.current)) ?? null;
  const apps = (await storage.get<AppsReport>(KEYS.apps)) ?? null;
  const widgets = (await storage.get<WidgetsUpload>(KEYS.widgets)) ?? null;
  const open = live.seen();
  const lastSeen: Record<string, number> = { ...seen };
  for (const [client, time] of Object.entries(open)) {
    lastSeen[client] = Math.max(lastSeen[client] ?? 0, time);
  }
  return {
    revision: current?.revision ?? 0,
    savedAt: current?.savedAt ?? null,
    by: current?.by ?? null,
    appsUploadedAt: apps?.uploadedAt ?? null,
    widgetsUploadedAt: widgets?.uploadedAt ?? null,
    lastSeen,
    live: Object.keys(open).sort(),
  };
}

/** Sends the status to every open live socket (RC22). It holds no layout: a client loads what changed. */
export async function publishStatus(storage: Storage, live: Live): Promise<void> {
  const status = await readStatus(storage, live, (await storage.get<Record<string, number>>(KEYS.seen)) ?? {});
  live.send(identity => JSON.stringify({ identity, ...status } satisfies Status));
}

/** Stores `time` as "last seen" of `client` when it is newer than the stored one. */
export async function recordSeen(storage: Storage, client: string, time: number): Promise<void> {
  const seen = (await storage.get<Record<string, number>>(KEYS.seen)) ?? {};
  if (time > (seen[client] ?? 0)) {
    await storage.put(KEYS.seen, { ...seen, [client]: time });
  }
}

function summary(kept: Kept): KeptSummary {
  return { id: kept.id, revision: kept.revision, editedAt: kept.editedAt, savedAt: kept.savedAt, by: kept.by, keptAt: kept.keptAt, reason: kept.reason };
}

/**
 * Puts a version into the history and answers its id. A phone that cannot store the answer sends the same lost layout
 * again on each sync: that adds nothing.
 */
async function keep(storage: Storage, kept: Kept): Promise<string> {
  const history = (await storage.get<KeptSummary[]>(KEYS.history)) ?? [];
  if (kept.reason === 'conflict-lost' || kept.reason === 'unreadable') {
    const last = history.find(entry => entry.reason === kept.reason);
    const same = last === undefined ? undefined : await storage.get<Kept>(`kept:${last.id}`);
    if (same !== undefined && JSON.stringify(same.config) === JSON.stringify(kept.config)) {
      return same.id;
    }
  }
  const next = addToHistory(history, summary(kept));
  const nextIds = new Set(next.map(entry => entry.id));
  await storage.put(`kept:${kept.id}`, kept);
  await storage.put(KEYS.history, next);
  for (const dropped of history.filter(entry => !nextIds.has(entry.id))) {
    await storage.delete(`kept:${dropped.id}`);
  }
  return kept.id;
}

async function writeConfig(storage: Storage, request: Request, context: Context): Promise<Response> {
  const write = parseWriteRequest(await readBody(request));
  const current = (await storage.get<Stored>(KEYS.current)) ?? null;
  const outcome = decideWrite(current, write, { now: context.now, identity: context.identity.name, keptId: context.newId() });
  // First the version that leaves, so a failed write never replaces a layout without a copy.
  const keptId = outcome.kind === 'unchanged' || outcome.kept === null ? null : await keep(storage, outcome.kept);
  if (outcome.kind === 'accepted') {
    await storage.put(KEYS.current, outcome.current);
    await publishStatus(storage, context.live);
  }
  return json({ outcome: outcome.kind, current: outcome.current, keptId }, outcome.kind === 'rejected' ? 409 : 200);
}

/** `PUT /api/unreadable` `{text}`: a layout that the phone cannot read goes to the history before the phone replaces it (RC12). */
async function keepUnreadable(storage: Storage, request: Request, context: Context): Promise<Response> {
  const { text } = ((await readBody(request)) ?? {}) as { text?: unknown };
  if (typeof text !== 'string' || text === '') {
    return problem(400, 'text is not the text of a layout');
  }
  let config: unknown = text;
  try {
    config = JSON.parse(text);
  } catch {
    // Not JSON at all: the history keeps the text.
  }
  const { now } = context;
  return json({ keptId: await keep(storage, { id: context.newId(), revision: 0, config: config as Kept['config'], editedAt: now, savedAt: now, keptAt: now, by: `phone (${context.identity.name})`, reason: 'unreadable' }) });
}

/**
 * The address of a Florb pack in the stored layout (`settings.iconPackSources`), or null. The stored layout can come
 * from older rules, so the shape is checked here.
 */
function packSource(current: Stored | undefined, id: FlorbPackId): string | null {
  const sources: unknown = (current?.config as { settings?: { iconPackSources?: unknown } } | undefined)?.settings?.iconPackSources;
  if (typeof sources !== 'object' || sources === null) {
    return null;
  }
  const url: unknown = (sources as Record<string, unknown>)[id];
  return typeof url === 'string' ? url : null;
}

/**
 * `GET /api/icon-pack/<id>`: the Florb pack at the address that the stored layout names for it. The editor needs this
 * because a browser page cannot read a pack from a site without CORS headers. The server fetches only addresses from
 * the stored layout, with the checks of `downloadPack` (https only, no cookies, size and time limits, the pack format,
 * the pack id). It answers the checked pack JSON.
 */
async function iconPack(storage: Storage, id: string, context: Context): Promise<Response> {
  if (!id.startsWith('florb:') || !isIconPackId(id)) {
    return problem(400, 'Only a Florb pack id like florb:name has an address');
  }
  const url = packSource(await storage.get<Stored>(KEYS.current), id as FlorbPackId);
  if (url === null) {
    return problem(404, 'The layout has no address for this pack in settings.iconPackSources');
  }
  try {
    const download = await downloadPack(id as FlorbPackId, url, context.fetch);
    return new Response(download.json, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  } catch (error) {
    return problem(502, `The pack did not load: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Handles one `/api/...` request of an identity that Access let in. */
export async function handleApi(storage: Storage, request: Request, context: Context): Promise<Response> {
  const path = new URL(request.url).pathname;
  const client = request.headers.get('x-florb-client') ?? 'unknown';
  try {
    const stored = (await storage.get<Record<string, number>>(KEYS.seen)) ?? {};
    const named = isClientName(client);
    // Known limit: storage keeps "last seen" of a call up to SEEN_WRITE_MS late; this answer and the live sockets are
    // exact. Revisit if a reader of the stored time needs it exact.
    const storedAt = stored[client];
    if (named && (storedAt === undefined || context.now - storedAt >= SEEN_WRITE_MS)) {
      await storage.put(KEYS.seen, { ...stored, [client]: context.now });
    }
    const seen = named ? { ...stored, [client]: context.now } : stored;
    const route = `${request.method} ${path}`;
    switch (route) {
      case 'GET /api/config':
        return json({ current: (await storage.get<Stored>(KEYS.current)) ?? null });
      case 'PUT /api/config':
        return await writeConfig(storage, request, context);
      case 'PUT /api/unreadable':
        return await keepUnreadable(storage, request, context);
      case 'GET /api/apps':
        return json({ report: (await storage.get<AppsReport>(KEYS.apps)) ?? null });
      case 'PUT /api/apps': {
        const report: AppsReport = { apps: parseApps(await readBody(request)), uploadedAt: context.now };
        await storage.put(KEYS.apps, report);
        await publishStatus(storage, context.live);
        return json({ uploadedAt: report.uploadedAt });
      }
      case 'GET /api/widgets':
        return json({ report: (await storage.get<WidgetsUpload>(KEYS.widgets)) ?? null });
      case 'PUT /api/widgets': {
        const report: WidgetsUpload = { ...parseWidgets(await readBody(request)), uploadedAt: context.now };
        await storage.put(KEYS.widgets, report);
        await publishStatus(storage, context.live);
        return json({ uploadedAt: report.uploadedAt });
      }
      case 'GET /api/diagnostics': {
        const since = Number(new URL(request.url).searchParams.get('since') ?? '0');
        if (!Number.isFinite(since)) {
          return problem(400, 'since is not a number of ms since 1970');
        }
        const lines = (await storage.get<DiagnosticLine[]>(KEYS.diagnostics)) ?? [];
        return json({ lines: lines.filter(line => line.t >= since) });
      }
      case 'PUT /api/diagnostics': {
        const added = parseDiagnostics(await readBody(request));
        const kept = keepNewestDiagnostics((await storage.get<DiagnosticLine[]>(KEYS.diagnostics)) ?? [], added);
        await storage.put(KEYS.diagnostics, kept);
        return json({ kept: kept.length });
      }
      case 'GET /api/history':
        return json({ history: (await storage.get<KeptSummary[]>(KEYS.history)) ?? [] });
      case 'GET /api/status': {
        const status: Status = { identity: context.identity.name, ...(await readStatus(storage, context.live, seen)) };
        return json(status);
      }
    }
    if (request.method === 'GET' && path.startsWith('/api/icon-pack/')) {
      return await iconPack(storage, decodeURIComponent(path.slice('/api/icon-pack/'.length)), context);
    }
    if (request.method === 'GET' && path.startsWith('/api/history/')) {
      const kept = await storage.get<Kept>(`kept:${path.slice('/api/history/'.length)}`);
      return kept === undefined ? problem(404, 'No kept version with this id') : json({ kept });
    }
    return problem(404, `No route ${route}`);
  } catch (error) {
    if (error instanceof InvalidMessageError) {
      return problem(400, error.message);
    }
    if (error instanceof BodyTooLargeError) {
      return problem(413, `The body is larger than ${BODY_LIMIT} bytes`);
    }
    throw error;
  }
}
