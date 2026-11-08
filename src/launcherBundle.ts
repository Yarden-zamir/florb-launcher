/**
 * Signed bundles of the launcher pages (README R39). The layout names the address (`settings.launcherBundle`); this
 * module downloads the file and hands it to the native side, which checks the signature and the app version
 * (LauncherBundles.kt) and decides what loads. JavaScript never decides that a bundle is good.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import Florb from '../specs/NativeFlorb';
import { BUNDLE_SIZE_LIMIT, parseBundleStatus, type BundleState } from './bundleStatus';
import { downloadText } from './download';
import { createStore, subscribeConfig } from './store';

const bundleStore = createStore<BundleState>({ status: null, downloadError: null, working: false });

/** Downloads the bundle at `address` and installs it, or goes back to the APK's pages when `address` is undefined. */
async function sync(address: string | undefined): Promise<void> {
  bundleStore.set({ ...bundleStore.get(), working: true });
  try {
    const status =
      address === undefined
        ? await Florb.clearLauncherBundle()
        : await Florb.installLauncherBundle(address, await downloadText(address, BUNDLE_SIZE_LIMIT, 'application/json'));
    bundleStore.set({ status: parseBundleStatus(status), downloadError: null, working: false });
  } catch (problem) {
    const downloadError = problem instanceof Error ? problem.message : String(problem);
    bundleStore.set({ status: parseBundleStatus(await Florb.launcherBundleStatus()), downloadError, working: false });
  }
}

let watching = false;
let requested: string | undefined | null = null;

/**
 * Downloads the bundle when the launcher starts and when the address in the layout changes, never on every sync. To
 * make the phone take a new bundle at once, change the address, for example with `?v=<version>`.
 */
export function watchLauncherBundle(): void {
  if (watching) {
    return;
  }
  watching = true;
  subscribeConfig(state => {
    if (state.kind !== 'ready') {
      return;
    }
    const address = state.config.settings.launcherBundle;
    if (address === requested) {
      return;
    }
    requested = address;
    sync(address).catch(() => undefined);
  });
}

/** Downloads the bundle of the layout again, for Settings. */
export function checkLauncherBundleAgain(): void {
  sync(requested ?? undefined).catch(() => undefined);
}

/**
 * Reads the native status again, without a download. A bundle takes over when the launcher leaves the screen, so the
 * status of the last download can be out of date.
 */
function refreshStatus(): void {
  Florb.launcherBundleStatus().then(json => bundleStore.set({ ...bundleStore.get(), status: parseBundleStatus(json) }));
}

/** The bundle state for Settings. It reads the native status when Settings opens and when it comes to the front. */
export function useLauncherBundle(): BundleState {
  useEffect(() => {
    refreshStatus();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') {
        refreshStatus();
      }
    });
    return () => subscription.remove();
  }, []);
  return useSyncExternalStore(bundleStore.subscribe, bundleStore.get);
}
