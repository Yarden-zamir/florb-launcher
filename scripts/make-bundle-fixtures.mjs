#!/usr/bin/env node
// Makes the bundle fixtures that __tests__/bundle.test.ts and LauncherBundlesTest.kt read, with a new throwaway key.
// Both sides check the same files, so they read one format (docs/bundles.md). Run it after a change of the format.
//
//   node scripts/make-bundle-fixtures.mjs
import { generateKeyPairSync, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeBundle, publicKeyHex } from '../bin/bundle-lib.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'android/app/src/test/resources');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const files = { 'grid.html': '<!doctype html><p>grid ✓</p>', 'drawer.html': '<p>drawer</p>', 'search.html': '<p>search</p>', 'sheet.html': '<p>sheet</p>', 'canvas.html': '<p>canvas</p>', 'assets/app.js': 'console.log("hi")' };

const fixtures = {
  'bundle-key.txt': `${publicKeyHex(publicKey)}\n`,
  'bundle-ok.json': makeBundle({ files, version: 'test-1', minAppVersionCode: 13, sequence: 5, privateKey }),
  'bundle-newer-app.json': makeBundle({ files, version: 'test-2', minAppVersionCode: 999, sequence: 6, privateKey }),
  // makeBundle refuses to sign this one, so it is signed by hand: a bundle from before the sequence (RB8).
  'bundle-no-sequence.json': (() => {
    const payload = JSON.stringify({ florbBundle: 1, version: 'test-0', minAppVersionCode: 13, files });
    return JSON.stringify({ florbBundle: 1, payload, signature: sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('hex') });
  })(),
};
for (const [name, text] of Object.entries(fixtures)) {
  writeFileSync(join(out, name), text);
}
console.log(`Wrote ${Object.keys(fixtures).join(', ')} to ${out}`);
