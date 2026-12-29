/**
 * Remote control of the launcher: the data that the sync server (server/worker.ts), the phone (src/remote/sync.ts)
 * and the agent CLI (bin/florb-remote.mjs) exchange, and the conflict rule. The rule lives here only, so the server
 * and the tests use the same code.
 */
import { InvalidConfigError, validateConfig, type Config } from '../config';
import { isProviderName, type ResizeMode, type WidgetRules } from '../appWidgetGrid';

/** The configuration that the server holds, with its revision. Revision 0 means "no configuration yet". */
export type Stored = {
  readonly revision: number;
  readonly config: Config;
  /** When the writer made the change, in ms since 1970. The conflict rule compares this time. */
  readonly editedAt: number;
  /** When the server stored it, in ms since 1970. */
  readonly savedAt: number;
  /** Who wrote it: the client name and the Access identity. */
  readonly by: string;
};

/**
 * - `replaced`: a normal write replaced this version.
 * - `conflict-replaced`: a newer edit from a writer with an old revision replaced this version.
 * - `conflict-lost`: this write came from an old revision and was older than the stored version, so the server did not
 *   apply it.
 * - `unreadable`: a phone could not read its own layout and took the server's (RC12). `config` is what the phone had.
 */
export type KeptReason = 'replaced' | 'conflict-replaced' | 'conflict-lost' | 'unreadable';

/** A version that is not current any more (`addToHistory`). */
export type Kept = Stored & { readonly id: string; readonly keptAt: number; readonly reason: KeptReason };

/** Kept versions of normal writes, and as many of the other reasons. */
export const HISTORY_LIMIT = 50;

export type WriteRequest = {
  /** The revision that the writer started from. 0 when it never saw one. */
  readonly baseRevision: number;
  readonly editedAt: number;
  /** A short client name, for example "phone" or "agent". */
  readonly client: string;
  readonly config: Config;
};

export type WriteOutcome =
  | { readonly kind: 'accepted'; readonly current: Stored; readonly kept: Kept | null }
  | { readonly kind: 'unchanged'; readonly current: Stored }
  | { readonly kind: 'rejected'; readonly current: Stored; readonly kept: Kept };

/**
 * The conflict rule.
 * 1. The first write is accepted.
 * 2. A write with the same configuration as the stored one changes nothing, so a retry is safe.
 * 3. A write from the current revision is accepted.
 * 4. A write from another revision is a conflict: the later edit wins (last writer wins). The other version goes to
 *    the history, so nothing is lost. An edit time in the future counts as `now`, so a fast clock cannot always win.
 */
export function decideWrite(
  current: Stored | null,
  write: WriteRequest,
  context: { readonly now: number; readonly identity: string; readonly keptId: string },
): WriteOutcome {
  const editedAt = Math.min(write.editedAt, context.now);
  const incoming: Stored = {
    revision: (current?.revision ?? 0) + 1,
    config: write.config,
    editedAt,
    savedAt: context.now,
    by: `${write.client} (${context.identity})`,
  };
  const keep = (version: Stored, reason: KeptReason): Kept => ({ ...version, id: context.keptId, keptAt: context.now, reason });
  if (current === null) {
    return { kind: 'accepted', current: incoming, kept: null };
  }
  if (sameConfig(current.config, write.config)) {
    return { kind: 'unchanged', current };
  }
  if (write.baseRevision === current.revision) {
    return { kind: 'accepted', current: incoming, kept: keep(current, 'replaced') };
  }
  if (editedAt >= current.editedAt) {
    return { kind: 'accepted', current: incoming, kept: keep(current, 'conflict-replaced') };
  }
  // A lost write never had a revision of its own: it keeps the revision that it started from.
  return { kind: 'rejected', current, kept: keep({ ...incoming, revision: write.baseRevision }, 'conflict-lost') };
}

/**
 * Adds a kept version, newest first. Normal writes and conflicts each keep their newest `HISTORY_LIMIT`, so many small
 * saves never push out a layout that lost a conflict (RC4).
 */
export function addToHistory<T extends { readonly reason: KeptReason }>(history: ReadonlyArray<T>, kept: T): T[] {
  const left = { normal: HISTORY_LIMIT, conflict: HISTORY_LIMIT };
  return [kept, ...history].filter(entry => (left[entry.reason === 'replaced' ? 'normal' : 'conflict'] -= 1) >= 0);
}

/**
 * Compares two configurations by content. `validateConfig` output has a fixed key order, so JSON text compares.
 * `stored` can come from older rules: then it is never the same as `incoming`.
 */
export function sameConfig(stored: Config, incoming: Config): boolean {
  let checked: Config;
  try {
    checked = validateConfig(stored);
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      return false;
    }
    throw error;
  }
  return JSON.stringify(checked) === JSON.stringify(validateConfig(incoming));
}

// --- Installed apps ---------------------------------------------------------------------------------------------

export type InstalledApp = { readonly label: string; readonly packageName: string };

export type AppsReport = { readonly apps: ReadonlyArray<InstalledApp>; readonly uploadedAt: number };

/** A phone has a few hundred apps. The limit only stops a broken client from filling the storage. */
export const APPS_LIMIT = 3000;

// --- Android widgets (README R73) -------------------------------------------------------------------------------

/**
 * One Android widget provider that is installed on the phone, with its size rules. No widget ids and nothing that a
 * widget shows: the same kind of data as the app list.
 */
export type WidgetProvider = WidgetRules & {
  /** `package/class`. */
  readonly provider: string;
  readonly label: string;
  /** The label of the app of the provider. */
  readonly app: string;
};

/** The part of each Android widget pane that its grid fills on the phone, in dp: the pane less the bars and the page dots. */
export type WidgetPaneSize = { readonly width: number; readonly height: number };

export type WidgetsReport = {
  readonly providers: ReadonlyArray<WidgetProvider>;
  /** By pane id. A pane that the phone did not lay out yet is missing. */
  readonly panes: Readonly<Record<string, WidgetPaneSize>>;
};

export type WidgetsUpload = WidgetsReport & { readonly uploadedAt: number };

/** A phone has a few hundred providers at most. The limit only stops a broken client from filling the storage. */
export const WIDGET_PROVIDERS_LIMIT = 2000;
const RESIZE_MODES: ReadonlyArray<ResizeMode> = ['none', 'horizontal', 'vertical', 'both'];
/** dp sizes larger than any screen are a bug. */
const DP_LIMIT = 10_000;

// --- Parsing ----------------------------------------------------------------------------------------------------

export class InvalidMessageError extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function wholeNumber(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new InvalidMessageError(`${what} is not a whole number of 0 or more`);
  }
  return value;
}

function text(value: unknown, what: string, maxLength: number): string {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new InvalidMessageError(`${what} is not text of at most ${maxLength} characters`);
  }
  return value;
}

/** Checks a write. The configuration goes through the same validator as on the phone. */
export function parseWriteRequest(value: unknown): WriteRequest {
  if (!isObject(value)) {
    throw new InvalidMessageError('The body is not a JSON object');
  }
  let config: Config;
  try {
    config = validateConfig(value.config);
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      throw new InvalidMessageError(`config: ${error.message}`);
    }
    throw error;
  }
  return {
    baseRevision: wholeNumber(value.baseRevision, 'baseRevision'),
    editedAt: wholeNumber(value.editedAt, 'editedAt'),
    client: text(value.client, 'client', 40),
    config,
  };
}

/** Checks a stored version from the server. The phone uses it before it applies a remote configuration. */
export function parseStored(value: unknown): Stored {
  if (!isObject(value)) {
    throw new InvalidMessageError('The stored version is not a JSON object');
  }
  let config: Config;
  try {
    config = validateConfig(value.config);
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      throw new InvalidMessageError(`config: ${error.message}`);
    }
    throw error;
  }
  return {
    revision: wholeNumber(value.revision, 'revision'),
    config,
    editedAt: wholeNumber(value.editedAt, 'editedAt'),
    savedAt: wholeNumber(value.savedAt, 'savedAt'),
    by: text(value.by, 'by', 400),
  };
}

export function parseApps(value: unknown): InstalledApp[] {
  if (!isObject(value) || !Array.isArray(value.apps)) {
    throw new InvalidMessageError('The body has no apps list');
  }
  if (value.apps.length > APPS_LIMIT) {
    throw new InvalidMessageError(`More than ${APPS_LIMIT} apps`);
  }
  return value.apps.map((app, index) => {
    if (!isObject(app)) {
      throw new InvalidMessageError(`apps[${index}] is not an object`);
    }
    return {
      label: text(app.label, `apps[${index}].label`, 200),
      packageName: text(app.packageName, `apps[${index}].packageName`, 200),
    };
  });
}

function dp(value: unknown, what: string): number {
  const number = wholeNumber(value, what);
  if (number > DP_LIMIT) {
    throw new InvalidMessageError(`${what} is larger than ${DP_LIMIT} dp`);
  }
  return number;
}

/** Checks the widget report of the phone (`PUT /api/widgets`, docs/remote.md RC21). */
export function parseWidgets(value: unknown): WidgetsReport {
  if (!isObject(value) || !Array.isArray(value.providers) || !isObject(value.panes)) {
    throw new InvalidMessageError('The body has no providers list and panes object');
  }
  if (value.providers.length > WIDGET_PROVIDERS_LIMIT) {
    throw new InvalidMessageError(`More than ${WIDGET_PROVIDERS_LIMIT} widget providers`);
  }
  const providers = value.providers.map((raw, index): WidgetProvider => {
    const what = `providers[${index}]`;
    if (!isObject(raw)) {
      throw new InvalidMessageError(`${what} is not an object`);
    }
    const provider = text(raw.provider, `${what}.provider`, 300);
    if (!isProviderName(provider)) {
      throw new InvalidMessageError(`${what}.provider is not an Android component name (package/class)`);
    }
    const resize = raw.resize;
    if (typeof resize !== 'string' || !RESIZE_MODES.includes(resize as ResizeMode)) {
      throw new InvalidMessageError(`${what}.resize is not one of ${RESIZE_MODES.join(', ')}`);
    }
    return {
      provider,
      label: text(raw.label, `${what}.label`, 200),
      app: text(raw.app, `${what}.app`, 200),
      minWidth: dp(raw.minWidth, `${what}.minWidth`),
      minHeight: dp(raw.minHeight, `${what}.minHeight`),
      minResizeWidth: dp(raw.minResizeWidth, `${what}.minResizeWidth`),
      minResizeHeight: dp(raw.minResizeHeight, `${what}.minResizeHeight`),
      maxResizeWidth: dp(raw.maxResizeWidth, `${what}.maxResizeWidth`),
      maxResizeHeight: dp(raw.maxResizeHeight, `${what}.maxResizeHeight`),
      targetCellWidth: dp(raw.targetCellWidth, `${what}.targetCellWidth`),
      targetCellHeight: dp(raw.targetCellHeight, `${what}.targetCellHeight`),
      resize: resize as ResizeMode,
      paddingWidth: dp(raw.paddingWidth, `${what}.paddingWidth`),
      paddingHeight: dp(raw.paddingHeight, `${what}.paddingHeight`),
    };
  });
  const panes: Record<string, WidgetPaneSize> = {};
  const entries = Object.entries(value.panes);
  if (entries.length > 200) {
    throw new InvalidMessageError('More than 200 panes');
  }
  for (const [id, size] of entries) {
    if (id.length < 1 || id.length > 100 || !isObject(size)) {
      throw new InvalidMessageError(`panes.${id.slice(0, 100)} is not a pane id with a size`);
    }
    const width = dp(size.width, `panes.${id}.width`);
    const height = dp(size.height, `panes.${id}.height`);
    if (width < 1 || height < 1) {
      throw new InvalidMessageError(`panes.${id} has no size`);
    }
    panes[id] = { width, height };
  }
  return { providers, panes };
}

// --- Diagnostics (docs/remote.md RC18 to RC20) ------------------------------------------------------------------

/** The tags of `Diagnostics.Tag` in Diagnostics.kt. */
export const DIAGNOSTIC_TAGS = ['icons', 'bridge', 'exit', 'crash', 'pane', 'slow', 'page', 'focus'] as const;
export type DiagnosticTag = (typeof DIAGNOSTIC_TAGS)[number];

/** One line of Florb's diagnostic log: a number that grows on the phone, the time in ms since 1970, a tag and a text. */
export type DiagnosticLine = { readonly seq: number; readonly t: number; readonly tag: DiagnosticTag; readonly text: string };

/** The same as `Diagnostics.TEXT_LIMIT` in Diagnostics.kt. */
export const DIAGNOSTIC_TEXT_LIMIT = 300;
/** Lines of one upload. The phone keeps at most 500 lines. */
export const DIAGNOSTICS_PER_UPLOAD = 500;
/** The server keeps the newest lines whose JSON is at most this long. */
export const DIAGNOSTICS_KEEP = 200 * 1024;

function isDiagnosticTag(value: unknown): value is DiagnosticTag {
  return (DIAGNOSTIC_TAGS as ReadonlyArray<unknown>).includes(value);
}

/** Checks the lines of `PUT /api/diagnostics` (`{lines}`), and the phone's own log. */
export function parseDiagnostics(value: unknown): DiagnosticLine[] {
  if (!isObject(value) || !Array.isArray(value.lines)) {
    throw new InvalidMessageError('The body has no lines list');
  }
  if (value.lines.length > DIAGNOSTICS_PER_UPLOAD) {
    throw new InvalidMessageError(`More than ${DIAGNOSTICS_PER_UPLOAD} lines`);
  }
  return value.lines.map((line, index) => {
    if (!isObject(line)) {
      throw new InvalidMessageError(`lines[${index}] is not an object`);
    }
    if (!isDiagnosticTag(line.tag)) {
      throw new InvalidMessageError(`lines[${index}].tag is not one of ${DIAGNOSTIC_TAGS.join(', ')}`);
    }
    return { seq: wholeNumber(line.seq, `lines[${index}].seq`), t: wholeNumber(line.t, `lines[${index}].t`), tag: line.tag, text: text(line.text, `lines[${index}].text`, DIAGNOSTIC_TEXT_LIMIT) };
  });
}

/** The stored lines and the new ones, oldest first, without the oldest lines past `DIAGNOSTICS_KEEP`. */
export function keepNewestDiagnostics(stored: ReadonlyArray<DiagnosticLine>, added: ReadonlyArray<DiagnosticLine>): DiagnosticLine[] {
  const all = [...stored, ...added];
  let size = 2 + all.reduce((sum, line) => sum + JSON.stringify(line).length + 1, 0);
  let first = 0;
  while (size > DIAGNOSTICS_KEEP && first < all.length) {
    size -= JSON.stringify(all[first]).length + 1;
    first += 1;
  }
  return all.slice(first);
}

// --- Live updates (docs/remote.md RC22 to RC25) -----------------------------------------------------------------

/**
 * The answer of `GET /api/status`, and the message of the live socket. `lastSeen` holds the time of the last call or
 * ping of each client, for example `phone`. `live` lists the clients with an open live socket.
 */
export type Status = {
  readonly identity: string;
  readonly revision: number;
  readonly savedAt: number | null;
  readonly by: string | null;
  readonly appsUploadedAt: number | null;
  readonly widgetsUploadedAt: number | null;
  readonly lastSeen: Readonly<Record<string, number>>;
  readonly live: ReadonlyArray<string>;
};

/** The WebSocket of the live updates. The client names itself with `?client=<name>`: a browser cannot set headers. */
export const LIVE_PATH = '/api/live';
/** A client sends `LIVE_PING` every `LIVE_PING_MS`; the Durable Object answers `LIVE_PONG` without waking up. */
export const LIVE_PING = 'ping';
export const LIVE_PONG = 'pong';
export const LIVE_PING_MS = 30_000;
/** A socket without a pong after this time is dead: the client opens a new one. */
export const LIVE_PONG_WAIT_MS = 10_000;

/** A short name of lower-case letters, digits and dashes, for example `phone` or `editor`. */
export function isClientName(name: string): boolean {
  return name.length >= 1 && name.length <= 40 && [...name].every(char => (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '-');
}

/**
 * The live socket address of a server origin without a path (`https://host`, `http://localhost:8787`). String work, not
 * `URL`: the `URL` of React Native cannot change a protocol.
 */
export function liveAddress(origin: string, client: string): string {
  if (!isClientName(client)) {
    throw new Error(`"${client}" is not a client name`);
  }
  const lower = origin.toLowerCase();
  const secure = lower.startsWith('https://');
  if (!secure && !lower.startsWith('http://')) {
    throw new Error(`${origin} is not an http or https address`);
  }
  return `${secure ? 'wss' : 'ws'}://${origin.slice(secure ? 'https://'.length : 'http://'.length)}${LIVE_PATH}?client=${client}`;
}

function timeOrNull(value: unknown, what: string): number | null {
  return value === null ? null : wholeNumber(value, what);
}

/** Checks a status from the server: the answer of `GET /api/status` or a live message. */
export function parseStatus(value: unknown): Status {
  if (!isObject(value) || !isObject(value.lastSeen) || !Array.isArray(value.live)) {
    throw new InvalidMessageError('The status has no lastSeen object and live list');
  }
  const lastSeen: Record<string, number> = {};
  for (const [client, time] of Object.entries(value.lastSeen)) {
    lastSeen[client] = wholeNumber(time, `lastSeen.${client}`);
  }
  return {
    identity: text(value.identity, 'identity', 400),
    revision: wholeNumber(value.revision, 'revision'),
    savedAt: timeOrNull(value.savedAt, 'savedAt'),
    by: value.by === null ? null : text(value.by, 'by', 400),
    appsUploadedAt: timeOrNull(value.appsUploadedAt, 'appsUploadedAt'),
    widgetsUploadedAt: timeOrNull(value.widgetsUploadedAt, 'widgetsUploadedAt'),
    lastSeen,
    live: value.live.map((client, index) => text(client, `live[${index}]`, 40)),
  };
}
