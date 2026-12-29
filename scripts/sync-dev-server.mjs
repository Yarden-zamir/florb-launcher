#!/usr/bin/env node
// A local sync server for tests (docs/remote.md). It bundles server/worker.ts with the esbuild that kitshn uses,
// keeps the storage in memory, and stands in for Cloudflare Access:
// - a request with the header `cf-access-token: <token>` or the cookie `CF_Authorization=<token>` gets in, with a
//   signed `Cf-Access-Jwt-Assertion` like Access sends;
// - any other request goes to a login page that sets the cookie, like the Access login. The cookie is an Access JWT.
// It also stands in for the assets folder of kitshn.recipe.ts: it serves web/editor/dist (`npm run build:editor`),
// and for the hibernatable WebSockets of the Durable Object (scripts/live-node.mjs), so /api/live works.
// Usage: node scripts/sync-dev-server.mjs [port]. It prints the token for FLORB_REMOTE_TOKEN.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeLive } from './live-node.mjs';

const port = Number(process.argv[2] ?? '8787');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'florb-sync-'));
const outfile = join(work, 'worker.mjs');
const entry = join(work, 'entry.ts');
writeFileSync(
  entry,
  `export { default, FlorbStore, fromOtherSite } from ${JSON.stringify(join(root, 'server/worker.ts'))};
export { acceptLive, closeLive } from ${JSON.stringify(join(root, 'server/live.ts'))};
export { isClientName, LIVE_PATH, LIVE_PING, LIVE_PONG } from ${JSON.stringify(join(root, 'src/remote/protocol.ts'))};`,
);
execFileSync(
  'npx',
  ['--yes', 'esbuild@0.28.2', entry, '--bundle', '--format=esm', '--platform=neutral', '--conditions=workerd,worker,browser', `--outfile=${outfile}`, '--log-level=warning'],
  { cwd: work, stdio: 'inherit' },
);
const { default: worker, FlorbStore, fromOtherSite, acceptLive, closeLive, isClientName, LIVE_PATH, LIVE_PING, LIVE_PONG } = await import(pathToFileURL(outfile).href);
// The Workers runtime has this class; the stand-in answers the ping itself.
globalThis.WebSocketRequestResponsePair = class {};

const TEAM = 'dev-team.local';
const AUDIENCE = 'dev-audience';
const TOKEN = randomBytes(16).toString('hex');
const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'dev' };

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input) === `https://${TEAM}/cdn-cgi/access/certs` ? Promise.resolve(Response.json({ keys: [jwk] })) : realFetch(input, init);

const b64 = value => Buffer.from(typeof value === 'string' ? value : new Uint8Array(value)).toString('base64url');
/** The Access JWTs of this run. Each one is a valid cookie, like the application token of Access. */
const issued = new Set([TOKEN]);
async function accessJwt() {
  const head = `${b64(JSON.stringify({ alg: 'RS256', kid: 'dev' }))}.${b64(JSON.stringify({ iss: `https://${TEAM}`, aud: [AUDIENCE], exp: Math.floor(Date.now() / 1000) + 86_400, email: 'dev@localhost' }))}`;
  const token = `${head}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(head)))}`;
  issued.add(token);
  return token;
}

const data = new Map();
const storage = {
  get: async key => structuredClone(data.get(key)),
  put: async (key, value) => void data.set(key, structuredClone(value)),
  delete: async key => data.delete(key),
};
const live = nodeLive({ ping: LIVE_PING, pong: LIVE_PONG, onClose: socket => closeLive(live.state, storage, socket, Date.now()) });
const store = new FlorbStore({ storage, setWebSocketAutoResponse: () => undefined, ...live.state });
// Like Workers static assets with the default html handling: a path that ends in / serves its index.html.
const assetsRoot = join(root, 'web/editor/dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const ASSETS = {
  fetch: async request => {
    const path = normalize(decodeURIComponent(new URL(request.url).pathname));
    const file = join(assetsRoot, path.endsWith('/') ? `${path}index.html` : path);
    if (!file.startsWith(assetsRoot) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      return new Response('Not found. Run npm run build:editor first.', { status: 404 });
    }
    return new Response(readFileSync(file), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } });
  },
};
const env = { STORE: { idFromName: () => 'launcher', get: () => ({ fetch: request => store.fetch(request) }) }, ASSETS, KITSHN_ACCESS_TEAM_DOMAIN: TEAM, KITSHN_ACCESS_AUDIENCES: AUDIENCE };

const LOGIN = next => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px system-ui;padding:32px">
<h1>Dev Access login</h1><form method="post" action="/dev-access/login?next=${encodeURIComponent(next)}"><button style="font-size:20px;padding:12px 24px">Sign in</button></form>`;

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const cookie = (req.headers.cookie ?? '').split(';').map(part => part.trim()).find(part => part.startsWith('CF_Authorization='))?.slice('CF_Authorization='.length);
  const send = (status, headers, body) => {
    res.writeHead(status, headers);
    res.end(body);
  };
  console.log(`${req.method} ${url.pathname} ${req.headers['x-florb-client'] ?? ''}`);
  if (url.pathname === '/dev-access/login') {
    if (req.method === 'POST') {
      return send(302, { 'set-cookie': `CF_Authorization=${await accessJwt()}; Path=/; HttpOnly`, location: url.searchParams.get('next') ?? '/' }, '');
    }
    return send(200, { 'content-type': 'text/html' }, LOGIN(url.searchParams.get('next') ?? '/'));
  }
  if (url.pathname === '/cdn-cgi/access/logout') {
    return send(200, { 'set-cookie': 'CF_Authorization=; Path=/; Max-Age=0', 'content-type': 'text/html' }, 'Signed out');
  }
  if (req.headers['cf-access-token'] !== TOKEN && !issued.has(cookie)) {
    return send(302, { location: `/dev-access/login?next=${encodeURIComponent(url.pathname + url.search)}` }, '');
  }
  const headers = new Headers(Object.entries(req.headers).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value]] : [])));
  headers.set('cf-access-jwt-assertion', await accessJwt());
  const body = chunks.length > 0 && req.method !== 'GET' ? Buffer.concat(chunks) : undefined;
  try {
    const response = await worker.fetch(new Request(url, { method: req.method, headers, body }), env);
    send(response.status, Object.fromEntries(response.headers), Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    send(500, { 'content-type': 'text/plain' }, String(error));
  }
});
// The live socket. Like Access and the Worker, only a request with the token and from no other site gets in; the Durable
// Object part is server/live.ts.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const cookie = (req.headers.cookie ?? '').split(';').map(part => part.trim()).find(part => part.startsWith('CF_Authorization='))?.slice('CF_Authorization='.length);
  const client = url.searchParams.get('client') ?? '';
  console.log(`UPGRADE ${url.pathname} ${client}`);
  if ((req.headers['cf-access-token'] !== TOKEN && !issued.has(cookie)) || url.pathname !== LIVE_PATH || !isClientName(client) || fromOtherSite(new Request(url, { headers: req.headers.origin === undefined ? {} : { origin: req.headers.origin } }))) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  live.upgrade(req, socket, head, ws => acceptLive(live.state, storage, ws, { identity: 'dev@localhost', client }, Date.now()));
});
server.listen(port, () => {
  console.log(`Florb sync dev server on http://localhost:${port}`);
  console.log(`FLORB_REMOTE_TOKEN=${TOKEN}`);
});
