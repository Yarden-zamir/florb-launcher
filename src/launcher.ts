import { InstalledApps, RNLauncherKitHelper } from 'react-native-launcher-kit';
import NativeWebApps from '../specs/NativeWebApps';
import {
  byLabel,
  toLauncherApps,
  toWebLauncherApp,
  type LauncherApp,
} from './apps';
import { WEB_APPS } from './webApps';

/** Must match `applicationId` in android/app/build.gradle. */
export const OWN_PACKAGE = 'com.yardenzamir.quietlauncher';

export async function loadApps(): Promise<LauncherApp[]> {
  const raw = await InstalledApps.getApps({
    includeVersion: false,
    includeAccentColor: false,
  });
  const installed = toLauncherApps(raw).filter(
    app => app.packageName !== OWN_PACKAGE,
  );
  return [...installed, ...WEB_APPS.map(toWebLauncherApp)].sort(byLabel);
}

export async function launchApp(app: LauncherApp): Promise<void> {
  switch (app.kind) {
    case 'android':
      RNLauncherKitHelper.launchApplication(app.packageName);
      return;
    case 'web':
      if (!NativeWebApps) {
        throw new Error(
          'This build has no WebApps native module. Rebuild with a clean native cache.',
        );
      }
      await NativeWebApps.open(app.webApp);
      return;
  }
}

export async function isDefaultHome(): Promise<boolean> {
  return (
    (await RNLauncherKitHelper.getDefaultLauncherPackageName()) === OWN_PACKAGE
  );
}

/** Shows the system "set as Home app" dialog (RoleManager on Android 10+). */
export function requestDefaultHome(): Promise<boolean> {
  return RNLauncherKitHelper.requestDefaultLauncher();
}

/** Opens Android Home app settings, where the user picks the original launcher again. */
export function openHomeSettings(): Promise<boolean> {
  return RNLauncherKitHelper.openSetDefaultLauncher();
}

/** Refreshes the app list when apps are installed or removed. Returns an unsubscribe function. */
export function watchAppChanges(onChange: () => void): () => void {
  InstalledApps.startListeningForAppInstallations(() => onChange());
  InstalledApps.startListeningForAppRemovals(() => onChange());
  return () => {
    InstalledApps.stopListeningForAppInstallations();
    InstalledApps.stopListeningForAppRemovals();
  };
}
