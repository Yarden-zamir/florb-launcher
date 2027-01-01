/**
 * Sends the installed apps to the launcher panes: each app with its name from the settings, its final icon (through
 * the active icon pack, src/iconPack.ts `resolveIcon`) and whether it is hidden. The native side turns the icon files
 * into addresses that the panes can load (LauncherAssets.kt) and sends the list to every launcher pane.
 */
import Florb from '../specs/NativeFlorb';
import type { Config } from './config';
import type { LiveIcon } from '../web/launcher/src/protocol';
import { iconOf, iconsReadyFor, subscribeIcons, watchIcons, type IconsState } from './icons';
import { subscribeShownConfig } from './focus';
import { subscribeApps, type AppsState } from './store';

/** One app as `Florb.setLauncherApps` takes it. `icon`, `ownIcon` and the images of `live` are `file://` addresses or ''. */
export type NativeApp = {
  readonly packageName: string;
  readonly label: string;
  readonly icon: string;
  readonly ownIcon: string;
  readonly hidden: boolean;
  readonly live?: LiveIcon;
  /** Not for the pages: it sends the list again after an update, so the phone reads the times again. */
  readonly updated?: number;
};

export function launcherApps(apps: AppsState, config: Config, icons: IconsState): NativeApp[] {
  if (apps.kind !== 'ready') {
    return [];
  }
  const hidden = new Set(config.settings.hiddenApps);
  return apps.apps.map(app => {
    const icon = iconOf(app, config.settings, icons);
    return {
      packageName: app.packageName,
      label: config.settings.appLabels[app.packageName] ?? app.label,
      icon: icon.uri,
      ownIcon: app.icon,
      hidden: hidden.has(app.packageName),
      ...(icon.live === undefined ? {} : { live: icon.live }),
      ...(app.updated === undefined ? {} : { updated: app.updated }),
    };
  });
}

let started = false;

/** Starts once per JavaScript runtime. Sends the list again only when it changed. */
export function startLauncherApps(): void {
  if (started) {
    return;
  }
  started = true;
  watchIcons();
  let apps: AppsState = { kind: 'loading' };
  let config: Config | null = null;
  let icons: IconsState | null = null;
  let sent = '';
  const send = () => {
    // While the icons of a new pack render, keep the old list: no flash of the apps' own icons.
    if (config === null || icons === null || apps.kind !== 'ready' || !iconsReadyFor(icons, config.settings, apps)) {
      return;
    }
    const json = JSON.stringify(launcherApps(apps, config, icons));
    if (json !== sent) {
      sent = json;
      Florb.setLauncherApps(json);
    }
  };
  // The icon pack of the focus mode that is on (README R81).
  subscribeShownConfig(state => {
    config = state.kind === 'ready' ? state.config : null;
    send();
  });
  subscribeApps(state => {
    apps = state;
    send();
  });
  subscribeIcons(state => {
    icons = state;
    send();
  });
}
