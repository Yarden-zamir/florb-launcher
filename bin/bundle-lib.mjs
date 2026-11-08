// Signed bundles of the launcher pages (README R39): the format, signing and checking. bin/florb-bundle.mjs is the
// command line; LauncherBundles.kt checks the same format on the phone.
//
// File:    {"florbBundle": 1, "payload": "<JSON text>", "signature": "<128 hex digits>"}
// Payload: {"florbBundle": 1, "version": "<text>", "appVersionCode": <int>, "sequence": <int>, "files": {"grid.html": "<file text>", …}}
// The signature is Ed25519 over the UTF-8 bytes of the payload text. The phone refuses a sequence lower than the
// highest that it took (docs/bundles.md RB8), so an old signed bundle cannot come back. The phone serves a bundle only
// when appVersionCode is its own version code (RB9).

import { createPublicKey, sign, verify } from 'node:crypto';

/** The raw public key of the bundle signing key, in hex. The same as `LauncherBundles.PUBLIC_KEY`. */
export const PUBLIC_KEY = '31a771f20ab601e4dd459c82847a7c61803b097cd0ee32dcf07fee66e3e91eb6';
/** The same limits as LauncherBundles.kt. */
export const SIZE_LIMIT = 8_000_000;
export const FILES_LIMIT = 300;
/** The highest `sequence` and `appVersionCode`: a Kotlin Int. */
export const WHOLE_LIMIT = 2_147_483_647;
export const REQUIRED = ['grid.html', 'drawer.html', 'search.html', 'sheet.html', 'canvas.html'];
/** Known limit: text files only (LauncherBundles.kt). Revisit when the pages need images or fonts. */
export const TEXT_FILES = ['.html', '.js', '.css', '.json', '.svg', '.txt'];

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** A Node public key object for a raw Ed25519 key in hex. */
export function publicKeyFromHex(hex) {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });
}

/** The raw key in hex of a Node Ed25519 public key object. */
export function publicKeyHex(key) {
  const der = key.export({ format: 'der', type: 'spki' });
  if (der.length !== 44 || !der.subarray(0, 12).equals(SPKI_PREFIX)) {
    throw new Error('Not an Ed25519 public key');
  }
  return der.subarray(12).toString('hex');
}

/** Same rule as `LauncherBundles.wholeNumber`. */
export function isWhole(value) {
  return Number.isInteger(value) && value >= 1 && value <= WHOLE_LIMIT;
}

/** Same rule as `LauncherBundles.isPath`. */
export function isPath(path) {
  const allowed = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-';
  return (
    path.length >= 1 &&
    path.length <= 200 &&
    path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..' && [...segment].every(char => allowed.includes(char)))
  );
}

/**
 * Makes a signed bundle file from `files` (path → text). `privateKey` is a Node key object; it never leaves this
 * function. Throws when the bundle breaks a rule of the phone, so a bad bundle never gets a signature.
 */
export function makeBundle({ files, version, appVersionCode, sequence, privateKey }) {
  const paths = Object.keys(files).sort();
  const bad = paths.find(path => !isPath(path) || !TEXT_FILES.some(ending => path.endsWith(ending)));
  if (bad !== undefined) {
    throw new Error(`${bad} is not a text file with a plain path (${TEXT_FILES.join(' ')})`);
  }
  const missing = REQUIRED.filter(path => !paths.includes(path));
  if (missing.length > 0) {
    throw new Error(`The bundle has no ${missing.join(', ')}`);
  }
  if (paths.length > FILES_LIMIT) {
    throw new Error(`The bundle has more than ${FILES_LIMIT} files`);
  }
  if (typeof version !== 'string' || version.length < 1 || version.length > 40) {
    throw new Error('The version is not 1 to 40 characters');
  }
  if (!isWhole(appVersionCode)) {
    throw new Error(`appVersionCode is not a whole number from 1 to ${WHOLE_LIMIT}`);
  }
  if (!isWhole(sequence)) {
    throw new Error(`sequence is not a whole number from 1 to ${WHOLE_LIMIT}`);
  }
  const payload = JSON.stringify({ florbBundle: 1, version, appVersionCode, sequence, files: Object.fromEntries(paths.map(path => [path, files[path]])) });
  const signature = sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('hex');
  const text = JSON.stringify({ florbBundle: 1, payload, signature });
  if (text.length > SIZE_LIMIT) {
    throw new Error(`The bundle is larger than ${SIZE_LIMIT} characters`);
  }
  return text;
}

/**
 * Checks a bundle file like the phone does, except the app version and the highest sequence that a phone took:
 * returns `{version, appVersionCode, sequence, files}`.
 * Throws with the reason.
 */
export function checkBundle(text, publicKey = publicKeyFromHex(PUBLIC_KEY)) {
  if (text.length > SIZE_LIMIT) {
    throw new Error(`The bundle is larger than ${SIZE_LIMIT} characters`);
  }
  const envelope = JSON.parse(text);
  if (envelope?.florbBundle !== 1 || typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') {
    throw new Error('This is not a Florb bundle of format 1');
  }
  const isHex = envelope.signature.length === 128 && [...envelope.signature].every(char => '0123456789abcdefABCDEF'.includes(char));
  if (!isHex || !verify(null, Buffer.from(envelope.payload, 'utf8'), publicKey, Buffer.from(envelope.signature, 'hex'))) {
    throw new Error("The signature does not match Florb's key");
  }
  const body = JSON.parse(envelope.payload);
  const paths = Object.keys(body.files ?? {});
  if (body.florbBundle !== 1 || !isWhole(body.appVersionCode) || !isWhole(body.sequence) || !paths.every(isPath) || !REQUIRED.every(path => paths.includes(path))) {
    throw new Error('The signed part breaks a rule of the format');
  }
  return { version: body.version, appVersionCode: body.appVersionCode, sequence: body.sequence, files: body.files };
}
