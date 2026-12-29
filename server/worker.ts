/**
 * The Florb sync server: a kitshn Worker app (`cfApp` in kitshn.recipe.ts) with one Durable Object that holds the launcher
 * configuration, its history and the installed apps of the phone. Cloudflare Access guards the address; the Worker
 * checks the Access token again (server/access.ts) and serves the API (server/api.ts).
 */
import { accessSettings, AccessError, verifyAccessToken } from './access';
import { handleApi, type Storage } from './api';
import { acceptLive, closeLive, liveOf, type LiveSocket, type LiveState } from './live';
import { PHONE_PATH, phonePage } from './phone';
import { isClientName, LIVE_PATH, LIVE_PING, LIVE_PONG } from '../src/remote/protocol';

type DurableObjectId = unknown;
type DurableObjectStub = { fetch(request: Request): Promise<Response> };
type DurableObjectNamespace = { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): DurableObjectStub };

/** A server WebSocket of the Workers runtime, as far as this file uses it. */
type WorkerSocket = LiveSocket & { close(code?: number, reason?: string): void };
declare const WebSocketPair: new () => { readonly 0: WorkerSocket; readonly 1: WorkerSocket };
declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}
type HibernationState = LiveState<WorkerSocket> & {
  readonly storage: Storage;
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
};

/** The built editor files (`assets` in kitshn.recipe.ts). `runWorkerFirst` sends every request to the Worker first. */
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

const HOME_PAGE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Florb sync</title><body style="font:16px system-ui;padding:24px;max-width:640px;margin:auto">
<h1>Florb sync</h1><p>The remote control of Florb Launcher. See <code>docs/remote.md</code> in the repo.</p>
<ul><li><a href="/editor/">Layout editor</a></li><li><a href="/api/status">Status</a></li><li><a href="/api/config">Configuration</a></li>
<li><a href="/api/apps">Installed apps</a></li><li><a href="/api/history">History</a></li></ul></body>`;

/**
 * True for a request that a page of another site sent with the person's cookie (docs/remote.md RC26). Browsers name the
 * page in `Origin` on each WebSocket and each write; CORS does not stop a WebSocket. The phone names the server itself,
 * and the CLI sends no `Origin`.
 */
export function fromOtherSite(request: { readonly url: string; readonly headers: { get(name: string): string | null } }): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin !== new URL(request.url).origin;
}

function html(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const token = request.headers.get('cf-access-jwt-assertion') ?? '';
    let identity: string;
    try {
      const verified = await verifyAccessToken(token, accessSettings(env), Date.now());
      identity = verified.name;
    } catch (error) {
      if (error instanceof AccessError) {
        return problem(401, error.message);
      }
      throw error;
    }
    if (fromOtherSite(request)) {
      return problem(403, 'A page of another site may not call the sync server');
    }
    const path = new URL(request.url).pathname;
    if (path === PHONE_PATH) {
      return phonePage(request, token);
    }
    if (path === '/') {
      return html(HOME_PAGE);
    }
    // The editor files pass the same Access check as the API: only a signed-in identity gets them.
    if (path === EDITOR_PATH) {
      return Response.redirect(new URL(`${EDITOR_PATH}/`, request.url).href, 308);
    }
    if (path.startsWith(`${EDITOR_PATH}/`)) {
      const file = await env.ASSETS.fetch(request);
      const response = new Response(file.body, file);
      // No other site may show the editor in a frame and trick a click out of the person.
      response.headers.set('content-security-policy', "frame-ancestors 'none'");
      return response;
    }
    const forwarded = new Request(request);
    forwarded.headers.set(IDENTITY_HEADER, identity);
    // One store for the one launcher. Known limit: a second phone would share it. Revisit for more than one device.
    return env.STORE.get(env.STORE.idFromName('launcher')).fetch(forwarded);
  },
};

function problem(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });
}

export class FlorbStore {
  private readonly state: HibernationState;

  constructor(state: HibernationState) {
    this.state = state;
    // The runtime answers a ping without waking the object (RC23).
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair(LIVE_PING, LIVE_PONG));
  }

  async fetch(request: Request): Promise<Response> {
    const identity = request.headers.get(IDENTITY_HEADER);
    if (identity === null) {
      throw new Error('The Durable Object got a request without an identity: only the Worker may call it');
    }
    const now = Date.now();
    const url = new URL(request.url);
    if (url.pathname === LIVE_PATH) {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return problem(426, `${LIVE_PATH} takes only a WebSocket`);
      }
      const client = url.searchParams.get('client') ?? '';
      if (!isClientName(client)) {
        return problem(400, 'client is not a short name of a to z, 0 to 9 and -');
      }
      const pair = new WebSocketPair();
      await acceptLive(this.state, this.state.storage, pair[1], { identity, client }, now);
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    const context = { identity: { name: identity }, now, newId: () => crypto.randomUUID(), fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init), live: liveOf(this.state, now) };
    return handleApi(this.state.storage, request, context);
  }

  /** A client sends only the ping, which the auto-response answers. Anything else is a client bug. */
  async webSocketMessage(socket: WorkerSocket): Promise<void> {
    socket.close(1003, `Send only "${LIVE_PING}"`);
  }

  async webSocketClose(socket: WorkerSocket): Promise<void> {
    await closeLive(this.state, this.state.storage, socket, Date.now());
  }

  async webSocketError(socket: WorkerSocket): Promise<void> {
    await closeLive(this.state, this.state.storage, socket, Date.now());
  }
}
