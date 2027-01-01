/**
 * App names and icons for the editor. The phone sends names and package names only (RC8), so the icons come from the
 * active Florb pack at its address in `settings.iconPackSources` (R19). The server downloads it with the phone's
 * checks (RC16), and the editor picks icons in the phone's order (`resolveIcon` in src/iconPack.ts). Without a pack
 * icon, a letter tile shows.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { FlorbPackId, Settings } from '../../../src/config';
import { isDrawnPack, resolveIcon, type FlorbIconPack, type LoadedPack } from '../../../src/iconPack';
import type { InstalledApp } from '../../../src/remote/protocol';
import type { AppEntry } from '../../launcher/src/protocol';
import { getIconPack } from './api';

export type PackState =
  | { readonly kind: 'none' }
  /** An installed Android icon pack app: its icons live on the phone only. */
  | { readonly kind: 'android' }
  /** A pack that the phone draws from the apps' own icons, which live on the phone only. */
  | { readonly kind: 'drawn' }
  /** A Florb pack without an address in `iconPackSources`. */
  | { readonly kind: 'no-address'; readonly id: FlorbPackId }
  | { readonly kind: 'loading'; readonly id: FlorbPackId }
  | { readonly kind: 'ready'; readonly id: FlorbPackId; readonly pack: FlorbIconPack }
  | { readonly kind: 'failed'; readonly id: FlorbPackId; readonly message: string };

/** Loads the active Florb pack once per address. A save that changes the address loads it again. */
export function usePack(settings: Settings): PackState {
  const active = settings.iconPack;
  const url = active !== null && active.startsWith('florb:') ? settings.iconPackSources[active as FlorbPackId] : undefined;
  const [state, setState] = useState<PackState>({ kind: 'none' });
  useEffect(() => {
    if (active === null) {
      setState({ kind: 'none' });
      return;
    }
    if (!active.startsWith('florb:')) {
      setState({ kind: 'android' });
      return;
    }
    if (isDrawnPack(active)) {
      setState({ kind: 'drawn' });
      return;
    }
    const id = active as FlorbPackId;
    if (url === undefined) {
      setState({ kind: 'no-address', id });
      return;
    }
    let live = true;
    setState({ kind: 'loading', id });
    getIconPack(id)
      .then(pack => live && setState({ kind: 'ready', id, pack }))
      .catch((problem: unknown) => live && setState({ kind: 'failed', id, message: problem instanceof Error ? problem.message : String(problem) }));
    return () => {
      live = false;
    };
  }, [active, url]);
  return state;
}

/** What the pack state means for the person, or null when nothing is worth saying. */
export function packNote(state: PackState): string | null {
  switch (state.kind) {
    case 'none':
    case 'ready':
      return null;
    case 'android':
      return 'The active icon pack is an Android app on the phone, so the editor shows letter tiles.';
    case 'drawn':
      return 'The phone draws the active icon pack from its own app icons, so the editor shows letter tiles.';
    case 'no-address':
      return `The icon pack ${state.id} has no address in settings.iconPackSources, so the editor shows letter tiles.`;
    case 'loading':
      return `Loading the icon pack ${state.id}…`;
    case 'failed':
      return `The icon pack ${state.id} did not load (${state.message}), so the editor shows letter tiles.`;
  }
}

/**
 * Every app that the phone reported, plus the apps that the layout names but the phone did not report (for example
 * an app that was removed), as the `AppEntry` that the launcher tiles draw. `ownIcon` is empty: the server has no
 * icon files, so `Icon` falls back to a letter tile.
 */
export function useAppEntries(
  installed: ReadonlyArray<InstalledApp>,
  placed: ReadonlyArray<string>,
  settings: Settings,
  pack: PackState,
): ReadonlyMap<string, AppEntry> {
  return useMemo(() => {
    const ready = pack.kind === 'ready' ? pack : null;
    const loaded: LoadedPack | null = ready === null ? null : { id: ready.id, icons: ready.pack.icons, fallback: {}, live: {} };
    const picked: Record<string, string> = {};
    for (const [packageName, override] of Object.entries(settings.iconOverrides)) {
      if (override.kind === 'pack' && ready !== null && override.pack === ready.id) {
        picked[packageName] = ready.pack.icons[override.icon] ?? ready.pack.extras[override.icon] ?? '';
      }
    }
    const hidden = new Set(settings.hiddenApps);
    const names = new Map(installed.map(app => [app.packageName, app.label]));
    for (const packageName of placed) {
      if (!names.has(packageName)) {
        names.set(packageName, packageName);
      }
    }
    const entries = new Map<string, AppEntry>();
    for (const [packageName, label] of names) {
      const icon = resolveIcon(packageName, '', settings, loaded, picked).uri;
      entries.set(packageName, { packageName, label: settings.appLabels[packageName] ?? label, icon, ownIcon: '', hidden: hidden.has(packageName) });
    }
    return entries;
  }, [installed, placed, settings, pack]);
}
