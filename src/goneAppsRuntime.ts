/** Starts the check of src/goneApps.ts with the phone's calls (README R86). */
import Florb from '../specs/NativeFlorb';
import { LAUNCHER_ORIGIN, type Json } from '../web/launcher/src/protocol';
import { createGoneApps, type WriteResult } from './goneApps';
import { subscribeApps, subscribeConfig, type AppsState } from './store';

function readLauncherData(): Readonly<Record<string, Json>> | null {
  const { json } = Florb.readConfig();
  if (json === '') {
    return null;
  }
  const config = JSON.parse(json) as { appData?: Record<string, Record<string, Json>> };
  return config.appData?.[LAUNCHER_ORIGIN] ?? {};
}

function parseNames(json: string): string[] {
  const value: unknown = JSON.parse(json);
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [];
}

function parseWriteResult(value: string): WriteResult {
  if (value === 'stored' || value === 'changed' || value === 'none') {
    return value;
  }
  throw new Error(`Unknown result of changeLauncherData: ${value}`);
}

let started = false;

/** Starts once per JavaScript runtime. */
export function startGoneApps(): void {
  if (started) {
    return;
  }
  started = true;
  const check = createGoneApps({
    missing: async names => parseNames(await Florb.missingPackages(JSON.stringify(names))),
    read: readLauncherData,
    write: async change => parseWriteResult(await Florb.changeLauncherData(JSON.stringify(change))),
  });
  let apps: AppsState = { kind: 'loading' };
  subscribeApps(state => {
    apps = state;
    check(apps);
  });
  subscribeConfig(() => {
    check(apps);
  });
}
