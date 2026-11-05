import type { NativeWebApp } from '../specs/NativeWebApps';

/**
 * A web app that opens full screen inside Quiet Launcher, with its own cookies and Back history.
 * `android/app/src/main/java/com/yardenzamir/quietlauncher/WebAppActivity.kt` shows it.
 */
export type WebApp = Readonly<
  NativeWebApp & {
    /** Image URL for the app list. */
    icon: string;
  }
>;

const GROCERIES: WebApp = {
  id: 'groceries',
  label: 'Groceries',
  // The live address still has the old spelling. The renamed app moves to groceries.yarden-zamir.com and sends
  // visits from the old address there. Change `url` to the new address when that address is live.
  url: 'https://grocries.yarden-zamir.com/',
  appHosts: ['grocries.yarden-zamir.com', 'groceries.yarden-zamir.com'],
  // Groceries signs in with GitHub (OAuth). The GitHub pages show inside the app with an address bar.
  signInHosts: ['github.com'],
  themeColor: '#6C5CE7',
  icon: 'https://grocries.yarden-zamir.com/icon-192.png',
};

export const WEB_APPS: ReadonlyArray<WebApp> = [GROCERIES];
