/**
 * The HTTP API of the sync server. It runs inside one Durable Object, so requests run one at a time and each
 * read-decide-write below is atomic: Durable Object storage holds other requests while a storage call is open, and
 * this code awaits nothing else between the read and the write.
 */
import {
  addToHistory,
  decideWrite,
  InvalidMessageError,
  parseApps,
  parseWriteRequest,
  type AppsReport,
  type Kept,
  type Stored,
} from '../src/remote/protocol';
import type { Identity } from './access';

/** The part of Durable Object storage that the API uses. A Map-backed fake implements it in the tests. */
export type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
};

/** One line of `GET /api/history`. The full version is at `GET /api/history/<id>`. */
export type KeptSummary = Omit<Kept, 'config'>;

/** The answer of `GET /api/status`. `lastSeen` holds the time of the last call of each client, for example `phone`. */
export type Status = {
  readonly identity: string;
  readonly revision: number;
  readonly savedAt: number | null;
  readonly by: string | null;
  readonly appsUploadedAt: number | null;
  readonly lastSeen: Readonly<Record<string, number>>;
};

/** Requests above this size are refused. A layout is a few tens of KB. */
export const BODY_LIMIT = 512 * 1024;

const KEYS = { current: 'current', history: 'history', apps: 'apps', seen: 'seen' } as const;

type Context = { readonly identity: Identity; readonly now: number; readonly newId: () => string };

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

/** A short name of lower-case letters, digits and dashes. The header comes from the caller, so the server checks it. */
function isClientName(name: string): boolean {
  return name.length >= 1 && name.length <= 40 && [...name].every(char => (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '-');
}

function summary(kept: Kept): KeptSummary {
  return { id: kept.id, revision: kept.revision, editedAt: kept.editedAt, savedAt: kept.savedAt, by: kept.by, keptAt: kept.keptAt, reason: kept.reason };
}

async function keep(storage: Storage, kept: Kept): Promise<void> {
  const history = (await storage.get<KeptSummary[]>(KEYS.history)) ?? [];
  const next = addToHistory(history, summary(kept));
  const nextIds = new Set(next.map(entry => entry.id));
  await storage.put(`kept:${kept.id}`, kept);
  await storage.put(KEYS.history, next);
  for (const dropped of history.filter(entry => !nextIds.has(entry.id))) {
    await storage.delete(`kept:${dropped.id}`);
  }
}

async function writeConfig(storage: Storage, request: Request, context: Context): Promise<Response> {
  const write = parseWriteRequest(await readBody(request));
  const current = (await storage.get<Stored>(KEYS.current)) ?? null;
  const outcome = decideWrite(current, write, { now: context.now, identity: context.identity.name, keptId: context.newId() });
  if (outcome.kind === 'accepted') {
    await storage.put(KEYS.current, outcome.current);
  }
  if (outcome.kind !== 'unchanged' && outcome.kept !== null) {
    await keep(storage, outcome.kept);
  }
  return json(
    { outcome: outcome.kind, current: outcome.current, keptId: outcome.kind === 'unchanged' ? null : outcome.kept?.id ?? null },
    outcome.kind === 'rejected' ? 409 : 200,
  );
}

/** Handles one `/api/...` request of an identity that Access let in. */
export async function handleApi(storage: Storage, request: Request, context: Context): Promise<Response> {
  const path = new URL(request.url).pathname;
  const client = request.headers.get('x-florb-client') ?? 'unknown';
  try {
    const seen = (await storage.get<Record<string, number>>(KEYS.seen)) ?? {};
    if (isClientName(client)) {
      await storage.put(KEYS.seen, { ...seen, [client]: context.now });
    }
    const route = `${request.method} ${path}`;
    switch (route) {
      case 'GET /api/config':
        return json({ current: (await storage.get<Stored>(KEYS.current)) ?? null });
      case 'PUT /api/config':
        return await writeConfig(storage, request, context);
      case 'GET /api/apps':
        return json({ report: (await storage.get<AppsReport>(KEYS.apps)) ?? null });
      case 'PUT /api/apps': {
        const report: AppsReport = { apps: parseApps(await readBody(request)), uploadedAt: context.now };
        await storage.put(KEYS.apps, report);
        return json({ uploadedAt: report.uploadedAt });
      }
      case 'GET /api/history':
        return json({ history: (await storage.get<KeptSummary[]>(KEYS.history)) ?? [] });
      case 'GET /api/status': {
        const current = (await storage.get<Stored>(KEYS.current)) ?? null;
        const apps = (await storage.get<AppsReport>(KEYS.apps)) ?? null;
        const status: Status = {
          identity: context.identity.name,
          revision: current?.revision ?? 0,
          savedAt: current?.savedAt ?? null,
          by: current?.by ?? null,
          appsUploadedAt: apps?.uploadedAt ?? null,
          lastSeen: isClientName(client) ? { ...seen, [client]: context.now } : seen,
        };
        return json(status);
      }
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
