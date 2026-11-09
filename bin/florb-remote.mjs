#!/usr/bin/env node
// Remote control of Florb Launcher for people and agents. See docs/remote.md.
// No dependencies: Node 22 or later, and cloudflared for the Cloudflare Access login.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { convert19 } from './convert-1.9.mjs';
import { convert26 } from './convert-2.6.mjs';
import { convertV1 } from './convert-v1.mjs';
import { convertDynamicFolders } from './convert-dynamic-folders.mjs';
import { convertPaneIds } from './convert-pane-ids.mjs';
import { convertFolderCovers } from './convert-folder-covers.mjs';
import { convertWidgetGrid } from './convert-widget-grid.mjs';

let SERVER = process.env.FLORB_REMOTE_URL ?? 'https://florb-sync.yarden-zamir.com';
while (SERVER.endsWith('/')) {
  SERVER = SERVER.slice(0, -1);
}
const USAGE = `florb-remote <command>

  status                 revision, last writer, when the phone was last seen, the clients with a live socket
  get [--out <file>]     the current configuration as {revision, config, ...}
  apps                   the installed apps of the phone (label, packageName)
  widgets                the phone's Android widget providers and widget pane sizes (README R73)
  diagnostics [--since <30m|2h|1d|ISO time>]
                         the phone's diagnostic log, oldest first: time, tag, text (docs/remote.md RC18)
  put <file> [--base N]  write a configuration; <file> is the output of "get" (its revision is the base)
                         or a bare configuration with --base. Exit 3 when an older edit loses a conflict
  history                the kept versions, newest first
  kept <id>              one kept version with its configuration
  restore <id>           write a kept version back as the newest configuration
  convert-v1 [--dry-run] convert the version 1 layout on the server (until 1.7) to version 2 (1.8) and write it.
  convert-1.9 [--dry-run] convert a 1.8 layout (doubleTapToLock, swipeDownNotifications, pageIndicator) to 1.9 and write it.
  convert-2.6 [--dry-run] convert a 2.5 layout (folder apps, dock package names, dockGestures, dockIconScales,
                         recent apps without a name) to 2.6 and write it.
  convert-widget-grid [--dry-run] convert the Android widget panes of a layout of 2.9 or earlier (a column of
                         providers) to the cell grid and write it.
  convert-dynamic-folders [--dry-run] convert the recent apps tiles of a layout of 3.7 or earlier to dynamic folders
                         with the Recent rule (README R70) and write it.
  convert-pane-ids [--dry-run] convert the "Go to a pane" gestures and automations of a layout of 3.9 or earlier
                         from a map cell to a pane id (README R84) and write it.
  convert-folder-covers [--dry-run] convert the folder covers of a layout of 3.9 or earlier (a tap and a swipe up
                         gesture) to "cover": true on the folder (README R28, R85) and write it.
                         --dry-run prints the result and writes nothing. The old version stays in the history

Server: ${SERVER} (set FLORB_REMOTE_URL to change it).`;

function fail(message, code = 1) {
  process.stderr.write(`florb-remote: ${message}\n`);
  process.exit(code);
}

/** An Access token for the server. The first call opens the browser for the Access login (cloudflared). */
function accessToken() {
  if (SERVER.startsWith('http://localhost:') || SERVER.startsWith('http://127.0.0.1:')) {
    return process.env.FLORB_REMOTE_TOKEN ?? fail('a local server needs FLORB_REMOTE_TOKEN');
  }
  const read = () => {
    try {
      return execFileSync('cloudflared', ['access', 'token', `-app=${SERVER}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  let token = read();
  if (token === '') {
    process.stderr.write('florb-remote: sign in to Cloudflare Access in the browser window that opens.\n');
    const login = spawnSync('cloudflared', ['access', 'login', SERVER], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (login.error !== undefined) {
      fail(`cloudflared did not run: ${login.error.message}. Install it: brew install cloudflared`);
    }
    token = read();
  }
  return token === '' ? fail('no Access token; run: cloudflared access login ' + SERVER) : token;
}

async function call(method, path, body) {
  const response = await fetch(`${SERVER}${path}`, {
    method,
    redirect: 'manual',
    headers: { 'cf-access-token': accessToken(), 'x-florb-client': 'agent', 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) {
    fail(`HTTP ${response.status} without JSON: the Access login is missing or expired. Run: cloudflared access login ${SERVER}`);
  }
  return { status: response.status, body: await response.json() };
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

async function write(config, baseRevision) {
  const { status, body } = await call('PUT', '/api/config', { baseRevision, editedAt: Date.now(), client: 'agent', config });
  if (status === 409) {
    print({ outcome: body.outcome, current: { revision: body.current.revision, by: body.current.by }, keptId: body.keptId });
    fail(`a newer change won (revision ${body.current.revision}). Your version is kept as ${body.keptId}. Run "get" and apply your change again.`, 3);
  }
  if (status !== 200) {
    fail(body.error ?? `HTTP ${status}`);
  }
  print({ outcome: body.outcome, revision: body.current.revision, keptId: body.keptId });
  if (body.outcome === 'accepted' && body.current.revision !== baseRevision + 1) {
    process.stderr.write(`florb-remote: this write replaced a newer revision than ${baseRevision}. That version is kept as ${body.keptId}.\n`);
  }
}

/** The --since value as ms since 1970: a duration back from now (30m, 2h, 1d) or an ISO time. */
function sinceTime(value) {
  const units = { m: 60_000, h: 3_600_000, d: 86_400_000 };
  const unit = units[value.slice(-1)];
  const count = Number(value.slice(0, -1));
  if (unit !== undefined && value.length > 1 && Number.isFinite(count) && count >= 0) {
    return Date.now() - count * unit;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? fail(`--since needs a duration like 30m, 2h or 1d, or an ISO time, not "${value}"`) : time;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'status':
      return print((await call('GET', '/api/status')).body);
    case 'get': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration yet: turn on Settings > Remote control on the phone');
      }
      const out = option(args, '--out');
      return out === undefined ? print(current) : writeFileSync(out, `${JSON.stringify(current, null, 2)}\n`);
    }
    case 'apps': {
      const { report } = (await call('GET', '/api/apps')).body;
      return print(report ?? fail('the phone has not sent its apps yet'));
    }
    case 'widgets': {
      const { report } = (await call('GET', '/api/widgets')).body;
      return print(report ?? fail('the phone has not sent its widgets yet'));
    }
    case 'diagnostics': {
      const since = option(args, '--since');
      const { lines } = (await call('GET', `/api/diagnostics?since=${since === undefined ? 0 : sinceTime(since)}`)).body;
      for (const line of lines) {
        process.stdout.write(`${new Date(line.t).toISOString()}  ${line.tag.padEnd(6)}  ${line.text}\n`);
      }
      return lines.length === 0 ? process.stderr.write('florb-remote: no diagnostic lines in that time\n') : undefined;
    }
    case 'put': {
      const file = args[0] ?? fail('put needs a file');
      const value = JSON.parse(readFileSync(file, 'utf8'));
      const wrapped = value.version === undefined && value.config !== undefined;
      const base = option(args, '--base') ?? (wrapped ? value.revision : undefined);
      if (base === undefined || !Number.isSafeInteger(Number(base))) {
        fail('put needs the base revision: use the output of "get", or pass --base <revision>');
      }
      return write(wrapped ? value.config : value, Number(base));
    }
    case 'history':
      return print((await call('GET', '/api/history')).body.history);
    case 'convert-v1': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      if (current.config.version !== 1) {
        fail(`the configuration on the server is version ${current.config.version}, not 1: nothing to convert`);
      }
      const converted = convertV1(current.config);
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-1.9': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convert19(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no 1.8 settings: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-2.6': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convert26(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no 2.5 grid data: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-widget-grid': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convertWidgetGrid(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no Android widget pane of 2.9 or earlier: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-dynamic-folders': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convertDynamicFolders(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no recent apps tile: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-pane-ids': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convertPaneIds(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no "Go to a pane" action with a map cell: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'convert-folder-covers': {
      const { current } = (await call('GET', '/api/config')).body;
      if (current === null) {
        fail('the server has no configuration');
      }
      const converted = convertFolderCovers(current.config);
      if (converted === current.config) {
        fail('the configuration on the server has no folder cover of 3.9 or earlier: nothing to convert');
      }
      if (args.includes('--dry-run')) {
        return print(converted);
      }
      return write(converted, current.revision);
    }
    case 'kept':
    case 'restore': {
      const id = args[0] ?? fail(`${command} needs an id from "history"`);
      const { status, body } = await call('GET', `/api/history/${encodeURIComponent(id)}`);
      if (status !== 200) {
        fail(body.error ?? `HTTP ${status}`);
      }
      if (command === 'kept') {
        return print(body.kept);
      }
      const { current } = (await call('GET', '/api/config')).body;
      return write(body.kept.config, current?.revision ?? 0);
    }
    default:
      process.stdout.write(`${USAGE}\n`);
      process.exit(command === undefined || command === 'help' || command === '--help' ? 0 : 2);
  }
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)));
