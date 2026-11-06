import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * The native side of Florb Launcher: android/app/src/main/java/com/yardenzamir/florb/FlorbModule.kt.
 * Events (DeviceEventEmitter): `florbHomePressed`, `florbPageChanged` ({x, y}), `florbConfigChanged`.
 */
export interface Spec extends TurboModule {
  /** The stored launcher configuration as JSON, or '' before the first save. */
  getConfig(): string;
  /** Stores the launcher configuration. The native pager rebuilds its pages from it. */
  setConfig(json: string): void;
  openSettings(): void;
  /** Shows the page at map position x, y (Home is 0, 0). */
  showPage(x: number, y: number): void;
  /** While true, the native pager leaves every gesture to the page: dragging an icon, resizing a folder. */
  holdPager(hold: boolean): void;
  haptic(): void;
  expandNotifications(): void;
  /** Locks the screen through the accessibility service. Resolves false when the service is off. */
  lockScreen(): Promise<boolean>;
  openAccessibilitySettings(): void;
  /** App shortcuts as JSON `[{id, label}]`. Empty unless Florb is the default Home app. */
  getShortcuts(packageName: string): Promise<string>;
  startShortcut(packageName: string, shortcutId: string): void;
  openAppInfo(packageName: string): void;
  uninstallApp(packageName: string): void;
  pickWallpaper(): void;
  /** Shows the site page in picker mode: tap parts of the page to hide them. */
  pickElements(pageId: string): void;
  /** Remote control: opens `url` in a sign-in WebView that shares the cookies of site pages (SignInActivity.kt). */
  openSignIn(url: string): void;

  // --- Icon packs (IconPacks.kt). A pack id is `florb:<id>` or `android:<package name>`. ---
  /** Stored Florb packs and installed Android icon pack apps, as JSON `[{id, name, version}]`. */
  listIconPacks(): Promise<string>;
  /** Stores a Florb pack that src/iconPack.ts checked. Replaces a stored pack with the same id. */
  saveIconPack(json: string): Promise<void>;
  removeIconPack(packId: string): Promise<void>;
  /** Renders the pack's icons for every installed app to PNG files: JSON `{icons: {package: uri}, fallback: {package: uri}}`. */
  loadIconPack(packId: string): Promise<string>;
  /** Names of all icons in the pack, for "Change icon": JSON `[name]`. */
  listPackIcons(packId: string): Promise<string>;
  /** One icon of the pack as a PNG file address, or '' when it cannot render. */
  renderPackIcon(packId: string, name: string): Promise<string>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Florb');
