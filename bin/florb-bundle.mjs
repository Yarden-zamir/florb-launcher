#!/usr/bin/env node
// Makes and checks signed bundles of the launcher pages (README R39, docs/bundles.md).
//
//   bin/florb-bundle.mjs build --out <file> [--dist web/launcher/dist] [--key <private key PEM>] [--version <text>] [--min-app <code>]
//   bin/florb-bundle.mjs verify <file> [--public-key <public key PEM>]
//
// build reads the private key from ~/.config/florb/bundle-signing-key.pem unless --key names another file. It never
// prints, copies or uploads the key. Run `npm run build:web` first. --min-app defaults to the versionCode of
// android/app/build.gradle; --version defaults to "<versionName>+<git commit>".

import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_KEY, checkBundle, makeBundle, publicKeyHex } from './bundle-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_KEY = join(homedir(), '.config', 'florb', 'bundle-signing-key.pem');

function option(args, name) {
  const at = args.indexOf(name);
  if (at === -1) {
    return undefined;
  }
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${name} needs a value`);
  }
  return value;
}

function gradle(field) {
  const text = readFileSync(join(root, 'android/app/build.gradle'), 'utf8');
  const line = text.split('\n').find(candidate => candidate.trim().startsWith(`${field} `));
  if (line === undefined) {
    throw new Error(`android/app/build.gradle has no ${field}`);
  }
  return line.trim().slice(field.length).trim().split('"').join('');
}

function filesOf(dir) {
  const files = {};
  const walk = folder => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else {
        files[relative(dir, path).split(sep).join('/')] = readFileSync(path, 'utf8');
      }
    }
  };
  walk(dir);
  return files;
}

function build(args) {
  const out = option(args, '--out');
  if (out === undefined) {
    throw new Error('build needs --out <file>');
  }
  const privateKey = createPrivateKey(readFileSync(option(args, '--key') ?? DEFAULT_KEY));
  const signer = publicKeyHex(createPublicKey(privateKey));
  if (option(args, '--key') === undefined && signer !== PUBLIC_KEY) {
    throw new Error('The key does not match the public key in the app (LauncherBundles.PUBLIC_KEY)');
  }
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const version = option(args, '--version') ?? `${gradle('versionName')}+${commit}`;
  const minAppVersionCode = Number(option(args, '--min-app') ?? gradle('versionCode'));
  const text = makeBundle({ files: filesOf(option(args, '--dist') ?? join(root, 'web/launcher/dist')), version, minAppVersionCode, privateKey });
  writeFileSync(out, text);
  const { files } = checkBundle(text, createPublicKey(privateKey));
  console.log(`${out}: bundle ${version}, app version code ${minAppVersionCode} or later, ${Object.keys(files).length} files, ${text.length} characters`);
}

function check(args) {
  const file = args.find(arg => !arg.startsWith('--') && arg !== option(args, '--public-key'));
  if (file === undefined) {
    throw new Error('verify needs a file');
  }
  const keyFile = option(args, '--public-key');
  const result = checkBundle(readFileSync(file, 'utf8'), keyFile === undefined ? undefined : createPublicKey(readFileSync(keyFile)));
  console.log(`${file}: signature OK; bundle ${result.version}, app version code ${result.minAppVersionCode} or later, ${Object.keys(result.files).length} files`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'build') {
    build(args);
  } else if (command === 'verify') {
    check(args);
  } else {
    throw new Error('Usage: florb-bundle.mjs build --out <file> | verify <file>');
  }
} catch (problem) {
  console.error(`florb-bundle: ${problem instanceof Error ? problem.message : String(problem)}`);
  process.exit(1);
}
