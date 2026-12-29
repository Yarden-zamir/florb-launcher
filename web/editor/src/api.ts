/**
 * The sync server API (docs/remote.md), called from the same origin. The browser sends the Access cookie; the Worker
 * checks the Access token on every call. The editor names itself `editor` in `x-florb-client` and in each write.
 */
import { validateConfig, type Config, type FlorbPackId } from '../../../src/config';
import { parseIconPack, type FlorbIconPack } from '../../../src/iconPack';
import { parseApps, parseStatus, parseStored, parseWidgets, type InstalledApp, type Kept, type Status, type Stored, type WidgetsUpload } from '../../../src/remote/protocol';
import type { KeptSummary } from '../../../server/api';

export const CLIENT = 'editor';

/** The Access session ended: a call got the Access login redirect instead of an answer. */
export class SignedOutError extends Error {}

export class ApiError extends Error {}

/** No answer at all: the server or the network is down. */
export class OfflineError extends ApiError {}

/** A save that never ends would block every later one. */
const CALL_LIMIT_MS = 60_000;

async function request(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    // Access answers an ended session with a redirect to its login page. Do not follow it.
    response = await fetch(path, { ...init, credentials: 'same-origin', redirect: 'manual', signal: AbortSignal.timeout(CALL_LIMIT_MS) });
  } catch {
    throw new OfflineError('The sync server does not answer. Try again when the top bar says "live"; your edits stay in this browser.');
  }
  if (response.type === 'opaqueredirect' || response.status === 401) {
    throw new SignedOutError('The sign-in ended');
  }
  return response;
}

type Answer = { readonly status: number; readonly body: Record<string, unknown> };

async function call(method: 'GET' | 'PUT', path: string, body?: unknown): Promise<Answer> {
  const response = await request(path, {
    method,
    headers: { accept: 'application/json', 'x-florb-client': CLIENT, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(`${method} ${path} answered HTTP ${response.status} without JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(`${method} ${path} answered something that is not a JSON object`);
  }
  return { status: response.status, body: parsed as Record<string, unknown> };
}

function ok(answer: Answer, what: string): Record<string, unknown> {
  if (answer.status !== 200) {
    throw new ApiError(`${what}: HTTP ${answer.status} ${typeof answer.body.error === 'string' ? answer.body.error : ''}`.trim());
  }
  return answer.body;
}

export async function getStatus(): Promise<Status> {
  return parseStatus(ok(await call('GET', '/api/status'), 'Status'));
}

/** The current layout, or null when the server has none. Throws `InvalidMessageError` for a layout that fails the checks. */
export async function getConfig(): Promise<Stored | null> {
  const body = ok(await call('GET', '/api/config'), 'Layout');
  return body.current === null ? null : parseStored(body.current);
}

export async function getApps(): Promise<{ readonly apps: ReadonlyArray<InstalledApp>; readonly uploadedAt: number } | null> {
  const body = ok(await call('GET', '/api/apps'), 'Apps');
  const report = body.report as { apps?: unknown; uploadedAt?: unknown } | null;
  if (report === null) {
    return null;
  }
  if (typeof report.uploadedAt !== 'number') {
    throw new ApiError('The app list has no upload time');
  }
  return { apps: parseApps(report), uploadedAt: report.uploadedAt };
}

/** The phone's Android widget providers and the sizes of its widget panes (README R73), or null before the first upload. */
export async function getWidgets(): Promise<WidgetsUpload | null> {
  const body = ok(await call('GET', '/api/widgets'), 'Widgets');
  const report = body.report as { uploadedAt?: unknown } | null;
  if (report === null) {
    return null;
  }
  if (typeof report.uploadedAt !== 'number') {
    throw new ApiError('The widget report has no upload time');
  }
  return { ...parseWidgets(report), uploadedAt: report.uploadedAt };
}

export async function getHistory(): Promise<ReadonlyArray<KeptSummary>> {
  const body = ok(await call('GET', '/api/history'), 'History');
  if (!Array.isArray(body.history)) {
    throw new ApiError('The history is not a list');
  }
  return body.history as KeptSummary[];
}

/** A kept version with its layout. Throws `InvalidConfigError` when the layout fails today's checks. */
export async function getKept(id: string): Promise<Kept & { readonly config: Config }> {
  const body = ok(await call('GET', `/api/history/${encodeURIComponent(id)}`), 'Kept version');
  const kept = body.kept as Kept;
  return { ...kept, config: validateConfig(kept.config) };
}

/**
 * The active Florb pack, through the server (`GET /api/icon-pack/<id>`): a pack site without CORS headers cannot answer
 * a browser page. The server checks the pack; the editor checks it again with the same rules.
 */
export async function getIconPack(id: FlorbPackId): Promise<FlorbIconPack> {
  const response = await request(`/api/icon-pack/${encodeURIComponent(id)}`, { headers: { 'x-florb-client': CLIENT } });
  const text = await response.text();
  if (response.status !== 200) {
    let message = `HTTP ${response.status}`;
    try {
      const body: unknown = JSON.parse(text);
      if (typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string') {
        message = (body as { error: string }).error;
      }
    } catch {
      // Not JSON: keep the status.
    }
    throw new ApiError(message);
  }
  return parseIconPack(text);
}

export type WriteResult =
  | { readonly kind: 'accepted' | 'unchanged'; readonly current: Stored }
  /** The server kept a newer edit; this write went to the history as `keptId`. */
  | { readonly kind: 'rejected'; readonly current: Stored; readonly keptId: string | null }
  | { readonly kind: 'refused'; readonly error: string };

/** One write through the conflict rule of `decideWrite` (RC3). */
export async function putConfig(baseRevision: number, editedAt: number, config: Config): Promise<WriteResult> {
  const answer = await call('PUT', '/api/config', { baseRevision, editedAt, client: CLIENT, config });
  const { body } = answer;
  if (answer.status === 400 || answer.status === 413) {
    return { kind: 'refused', error: typeof body.error === 'string' ? body.error : `HTTP ${answer.status}` };
  }
  if ((answer.status !== 200 && answer.status !== 409) || typeof body.outcome !== 'string') {
    throw new ApiError(`Save: HTTP ${answer.status}`);
  }
  const current = parseStored(body.current);
  if (body.outcome === 'rejected') {
    return { kind: 'rejected', current, keptId: typeof body.keptId === 'string' ? body.keptId : null };
  }
  if (body.outcome === 'accepted' || body.outcome === 'unchanged') {
    return { kind: body.outcome, current };
  }
  throw new ApiError(`Save: unknown outcome ${body.outcome}`);
}
