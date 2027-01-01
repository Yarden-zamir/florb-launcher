/** Changes of the panes in the layout that the settings screen makes. Plain TypeScript, so the tests use it too. */
import { KEYS } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN, type Json } from '../web/launcher/src/protocol';
import { paneAt, type AppData, type Config, type PaneSpec } from './config';

const dataKeys = (id: string): string[] => [KEYS.pane(id), KEYS.canvas(id)];

function withLauncherData(config: Config, change: (data: Record<string, Json>) => void): AppData {
  const data = { ...config.appData[LAUNCHER_ORIGIN] };
  change(data);
  return { ...config.appData, [LAUNCHER_ORIGIN]: data };
}

export function putPane(config: Config, pane: PaneSpec): Config {
  const exists = config.panes.some(candidate => candidate.id === pane.id);
  return { ...config, panes: exists ? config.panes.map(candidate => (candidate.id === pane.id ? pane : candidate)) : [...config.panes, pane] };
}

/**
 * The edit of a pane on top of the stored pane: only the fields that differ from `opened`, the pane as the editor opened
 * it. So a change that came while the editor was open stays (the sync, a host that the pane allowed).
 */
export function withPaneEdit(stored: PaneSpec, opened: PaneSpec, edited: PaneSpec): PaneSpec {
  const next: Record<string, unknown> = { ...stored };
  const before = opened as unknown as Record<string, unknown>;
  const after = edited as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (after[key] === undefined) {
      delete next[key];
    } else if (JSON.stringify(after[key]) !== JSON.stringify(before[key])) {
      next[key] = after[key];
    }
  }
  return next as unknown as PaneSpec;
}

/** The layout without a pane and without its tiles, so no data stays behind without a pane. */
export function removePane(config: Config, id: string): Config {
  const appData = withLauncherData(config, data => dataKeys(id).forEach(key => delete data[key]));
  return { ...config, panes: config.panes.filter(pane => pane.id !== id), appData };
}

/**
 * Undo of `removePane`: the pane of `before` and its tiles come back; every later change stays. When another pane took its
 * cell, the pane comes back off the map.
 */
export function putPaneBack(config: Config, before: Config, id: string): Config {
  const pane = before.panes.find(candidate => candidate.id === id);
  if (pane === undefined || config.panes.some(candidate => candidate.id === id)) {
    return config;
  }
  const taken = pane.at !== null && paneAt(config, pane.at) !== undefined;
  const old = before.appData[LAUNCHER_ORIGIN] ?? {};
  const appData = withLauncherData(config, data => {
    for (const key of dataKeys(id)) {
      if (old[key] !== undefined) {
        data[key] = old[key];
      }
    }
  });
  return { ...putPane(config, taken ? { ...pane, at: null } : pane), appData };
}
