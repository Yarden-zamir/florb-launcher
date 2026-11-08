/**
 * The status of the signed bundle of the launcher pages (README R39), as the native side reports it
 * (`LauncherBundles.status`). Plain TypeScript with no native module, so the tests use it too.
 */

/** Characters of a bundle file. The same as `LauncherBundles.SIZE_LIMIT`. */
export const BUNDLE_SIZE_LIMIT = 8_000_000;

/** `LauncherBundles.status` of the native side. */
export type BundleStatus = {
  readonly active: { readonly version: string; readonly address: string } | null;
  readonly serving: 'apk' | 'bundle';
  /** A change waits until the launcher leaves the screen. */
  readonly pending: boolean;
  readonly refused: { readonly address: string; readonly reason: string } | null;
  /** A good bundle for another app version code: it never serves (docs/bundles.md RB9). */
  readonly otherApp: { readonly address: string; readonly version: string; readonly appVersionCode: number } | null;
};

export type BundleState = { readonly status: BundleStatus | null; readonly downloadError: string | null; readonly working: boolean };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Throws on a status of another shape: the native side and this file disagree. */
export function parseBundleStatus(json: string): BundleStatus {
  const value: unknown = JSON.parse(json);
  if (!isObject(value) || (value.serving !== 'apk' && value.serving !== 'bundle') || typeof value.pending !== 'boolean') {
    throw new TypeError('The bundle status has another shape');
  }
  const { active, refused, otherApp } = value;
  if (active !== null && !(isObject(active) && typeof active.version === 'string' && typeof active.address === 'string')) {
    throw new TypeError('The bundle status has another shape');
  }
  if (refused !== null && !(isObject(refused) && typeof refused.address === 'string' && typeof refused.reason === 'string')) {
    throw new TypeError('The bundle status has another shape');
  }
  if (
    otherApp !== null &&
    !(isObject(otherApp) && typeof otherApp.address === 'string' && typeof otherApp.version === 'string' && Number.isInteger(otherApp.appVersionCode))
  ) {
    throw new TypeError('The bundle status has another shape');
  }
  return value as BundleStatus;
}

/** The status in words, for Settings. */
export function describeBundle(state: BundleState): string {
  const { status } = state;
  if (state.working) {
    return 'Checking the bundle…';
  }
  if (status === null) {
    return 'Not checked yet.';
  }
  const loads = status.serving === 'bundle' ? 'The launcher pages load from a signed bundle.' : 'The launcher pages load from the app.';
  const active = status.active === null ? '' : ` Bundle ${status.active.version} from ${status.active.address}.`;
  const pending = status.pending ? ' A change takes over when you leave the launcher.' : '';
  const refused = status.refused === null ? '' : ` Refused ${status.refused.address}: ${status.refused.reason}.`;
  const otherApp = status.otherApp === null ? '' : ` This bundle is for app version ${status.otherApp.appVersionCode}; the app's own pages are in use.`;
  const failed = state.downloadError === null ? '' : ` The download failed: ${state.downloadError}.`;
  return `${loads}${active}${pending}${refused}${otherApp}${failed}`;
}
