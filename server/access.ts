/**
 * Checks the Cloudflare Access token (`Cf-Access-Jwt-Assertion`) that Access adds to each request that it lets in.
 * kitshn gives the Worker the team domain and the audience tags (kitshn docs K-822, docs/user/app-identity.md).
 * The Worker never trusts the unsigned email header.
 */

export type AccessSettings = {
  /** For example `yarden.cloudflareaccess.com`, without `https://`. */
  readonly teamDomain: string;
  /** The AUD tags of the Access applications of this card. */
  readonly audiences: ReadonlyArray<string>;
};

/** Who made the request: an email for a person, a common name for a service token. */
export type Identity = { readonly name: string };

export class AccessError extends Error {}

type Jwk = JsonWebKey & { readonly kid?: string };
type FetchKeys = (url: string) => Promise<ReadonlyArray<Jwk>>;

/** Reads the settings from the Worker vars. A missing value is a deploy fault: it throws, and no request gets in. */
export function accessSettings(env: { readonly KITSHN_ACCESS_TEAM_DOMAIN?: string; readonly KITSHN_ACCESS_AUDIENCES?: string }): AccessSettings {
  const teamDomain = env.KITSHN_ACCESS_TEAM_DOMAIN?.trim() ?? '';
  const audiences = (env.KITSHN_ACCESS_AUDIENCES ?? '').split(',').map(tag => tag.trim()).filter(tag => tag !== '');
  if (teamDomain === '' || audiences.length === 0) {
    throw new Error('KITSHN_ACCESS_TEAM_DOMAIN and KITSHN_ACCESS_AUDIENCES must be set (kitshn sets them on deploy)');
  }
  return { teamDomain, audiences };
}

const keyCache = new Map<string, CryptoKey>();

async function defaultFetchKeys(url: string): Promise<ReadonlyArray<Jwk>> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new AccessError(`The Access keys did not load: HTTP ${response.status}`);
  }
  const body = (await response.json()) as { keys?: unknown };
  if (!Array.isArray(body.keys)) {
    throw new AccessError('The Access keys have no "keys" list');
  }
  return body.keys as Jwk[];
}

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  const base64 = part.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function base64UrlJson(part: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
  } catch {
    // A token that is not base64url JSON is not from Access: 401, not a crash.
    throw new AccessError('The token part is not base64url JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AccessError('The token part is not a JSON object');
  }
  return value as Record<string, unknown>;
}

async function signingKey(settings: AccessSettings, kid: string, fetchKeys: FetchKeys): Promise<CryptoKey> {
  const cacheKey = `${settings.teamDomain}/${kid}`;
  const cached = keyCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  // Access rotates its keys. An unknown kid loads the list again.
  const keys = await fetchKeys(`https://${settings.teamDomain}/cdn-cgi/access/certs`);
  const jwk = keys.find(key => key.kid === kid);
  if (jwk === undefined) {
    throw new AccessError('The token was signed with an unknown key');
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  keyCache.set(cacheKey, key);
  return key;
}

/** Verifies the token and returns the identity. Throws `AccessError` for any token that Access did not issue for this card. */
export async function verifyAccessToken(
  token: string | null,
  settings: AccessSettings,
  now: number,
  fetchKeys: FetchKeys = defaultFetchKeys,
): Promise<Identity> {
  if (token === null || token === '') {
    throw new AccessError('The request has no Access token');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AccessError('The Access token is not a JWT');
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = base64UrlJson(headerPart);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new AccessError('The Access token is not RS256 with a key id');
  }
  const key = await signingKey(settings, header.kid, fetchKeys);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlBytes(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) {
    throw new AccessError('The Access token signature is not valid');
  }
  const claims = base64UrlJson(payloadPart);
  const seconds = Math.floor(now / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < seconds) {
    throw new AccessError('The Access token expired');
  }
  if (typeof claims.nbf === 'number' && claims.nbf > seconds + 60) {
    throw new AccessError('The Access token is not valid yet');
  }
  if (claims.iss !== `https://${settings.teamDomain}`) {
    throw new AccessError('The Access token is from another team');
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.some(aud => typeof aud === 'string' && settings.audiences.includes(aud))) {
    throw new AccessError('The Access token is for another application');
  }
  const name = typeof claims.email === 'string' ? claims.email : typeof claims.common_name === 'string' ? claims.common_name : null;
  if (name === null) {
    throw new AccessError('The Access token has no email and no common name');
  }
  return { name };
}
