/**
 * The Florb sync server: a kitshn Worker app (kitshn.config.ts) with one Durable Object that holds the launcher
 * configuration, its history and the installed apps of the phone. Cloudflare Access guards the address; the Worker
 * checks the Access token again (server/access.ts) and serves the API (server/api.ts).
 */
import { accessSettings, AccessError, verifyAccessToken } from './access';
import { handleApi, type Storage } from './api';

type DurableObjectId = unknown;
type DurableObjectStub = { fetch(request: Request): Promise<Response> };
type DurableObjectNamespace = { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): DurableObjectStub };

/** The built editor files (`assets` in kitshn.config.ts). `runWorkerFirst` sends every request to the Worker first. */
type Assets = { fetch(request: Request): Promise<Response> };

export type Env = {
  readonly STORE: DurableObjectNamespace;
  readonly ASSETS: Assets;
  readonly KITSHN_ACCESS_TEAM_DOMAIN?: string;
  readonly KITSHN_ACCESS_AUDIENCES?: string;
};

/** The header that carries the verified identity from the Worker to the Durable Object. Only the Worker sets it. */
const IDENTITY_HEADER = 'x-florb-identity';

/** The layout editor (web/editor). Its built files sit under this path in the assets folder. */
export const EDITOR_PATH = '/editor';

const SIGNED_IN_PAGE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Florb sync</title><body style="font:18px system-ui;padding:32px;text-align:center">
<h1>Signed in</h1><p>Florb Launcher can sync now. This page closes by itself.</p></body>`;

const HOME_PAGE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Florb sync</title><body style="font:16px system-ui;padding:24px;max-width:640px;margin:auto">
<h1>Florb sync</h1><p>The remote control of Florb Launcher. See <code>docs/remote.md</code> in the repo.</p>
<ul><li><a href="/editor/">Layout editor</a></li><li><a href="/api/status">Status</a></li><li><a href="/api/config">Configuration</a></li>
<li><a href="/api/apps">Installed apps</a></li><li><a href="/api/history">History</a></li></ul></body>`;

function html(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let identity: string;
    try {
      const verified = await verifyAccessToken(request.headers.get('cf-access-jwt-assertion'), accessSettings(env), Date.now());
      identity = verified.name;
    } catch (error) {
      if (error instanceof AccessError) {
        return new Response(JSON.stringify({ error: error.message }), { status: 401, headers: { 'content-type': 'application/json' } });
      }
      throw error;
    }
    const path = new URL(request.url).pathname;
    if (path === '/signed-in') {
      return html(SIGNED_IN_PAGE);
    }
    if (path === '/') {
      return html(HOME_PAGE);
    }
    // The editor files pass the same Access check as the API: only a signed-in identity gets them.
    if (path === EDITOR_PATH) {
      return Response.redirect(new URL(`${EDITOR_PATH}/`, request.url).href, 308);
    }
    if (path.startsWith(`${EDITOR_PATH}/`)) {
      return env.ASSETS.fetch(request);
    }
    const forwarded = new Request(request);
    forwarded.headers.set(IDENTITY_HEADER, identity);
    // One store for the one launcher. Known limit: a second phone would share it. Revisit for more than one device.
    return env.STORE.get(env.STORE.idFromName('launcher')).fetch(forwarded);
  },
};

export class FlorbStore {
  private readonly storage: Storage;

  constructor(state: { readonly storage: Storage }) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const identity = request.headers.get(IDENTITY_HEADER);
    if (identity === null) {
      throw new Error('The Durable Object got a request without an identity: only the Worker may call it');
    }
    return handleApi(this.storage, request, { identity: { name: identity }, now: Date.now(), newId: () => crypto.randomUUID(), fetch: (input, init) => fetch(input, init) });
  }
}
