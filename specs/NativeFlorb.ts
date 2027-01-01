import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * The native side of Florb Launcher: android/app/src/main/java/com/yardenzamir/florb/FlorbModule.kt.
 * Events (DeviceEventEmitter): `florbConfigChanged` `{local}`, after the native side changed the stored configuration;
 * `local` is false when it only went back to the layout on the disk;
 * `florbFocusChanged`, after another focus mode came on (README R81); `florbAppsChanged`, after the app list changed.
 */
export interface Spec extends TurboModule {
  /**
   * The stored launcher configuration as JSON ('' before the first save), and its generation: the count of writes
   * that LayoutStore.kt made in this process (README R88).
   */
  readConfig(): { generation: number; json: string };
  /**
   * Stores the launcher configuration when the stored one is still `baseGeneration`, and shows it. `replaces` is ''
   * for an edit; `server`, `conflict` or `restore` first copies the old layout (README R92). It answers once the layout is on the
   * disk: JSON
   * `{outcome: "stored", generation}`, `{outcome: "changed", generation}` (another write came first: nothing stored;
   * read again and change that), or `{outcome: "refused", message}` (the native side cannot read or copy it: nothing stored).
   */
  setConfig(json: string, baseGeneration: number, replaces: string): Promise<string>;
  /** The copies of earlier layouts, newest first: JSON `[{id, at, reason, version}]` (LayoutCopies.kt, README R92). */
  listLayoutCopies(): Promise<string>;
  /** The exact text of one copy. */
  readLayoutCopy(id: string): Promise<string>;
  /** Opens Android's share sheet with the exact text of a copy, or of the layout of now for '', as a .json file. */
  shareLayout(id: string): Promise<void>;
  /** Opens Android's document picker and answers the text of the file (LayoutFile.kt), or '' when the person picks none. */
  pickLayoutFile(): Promise<string>;
  /** The focus mode that shows now: JSON `FocusState` of web/launcher/src/protocol.ts (Focus.kt). */
  getFocus(): string;
  /**
   * The installed apps for the launcher pages, as JSON `[{packageName, label, icon, ownIcon, hidden}]` with `file://`
   * icon addresses (src/launcherApps.ts). The native side sends them to every launcher page.
   */
  setLauncherApps(json: string): void;
  openSettings(): void;
  /** Launcher settings > Search settings: shows the search pane, or Home's search, with Search settings open. */
  openSearchSettings(): void;
  /** Shows the page at map position x, y (Home is 0, 0). */
  showPage(x: number, y: number): void;
  /** Shows a website pane in picker mode: tap parts of the page to hide them. */
  pickElements(paneId: string): void;
  /** Opens the add sheet (README R61) for an https `url`, or with an empty field for ''. */
  openAddSite(url: string): void;
  /** Opens the Florb actions list (README R60). */
  openFlorbActions(): void;
  /** Remote control: opens the sign-in of the sync server `server` in the browser (SignInActivity.kt). */
  openSignIn(server: string): void;
  /** The settings of the remote control as JSON (src/remote/runtime.ts), '' before the first save (SyncSettings.kt). */
  readSyncSettings(): Promise<string>;
  writeSyncSettings(json: string): Promise<void>;

  // --- Apps (the Kotlin package florb/apps) ---
  /**
   * The apps of every profile, without Florb and without the private space (ProfileApps.kt): JSON
   * `[{packageName, label, icon, updated}]` (src/apps.ts). It waits for the first read after a start.
   */
  installedApps(): Promise<string>;
  isDefaultHome(): Promise<boolean>;
  /** Asks the person to make Florb the Home app. Answers whether it is, after the dialog. */
  requestDefaultHome(): Promise<boolean>;
  openHomeSettings(): void;

  // --- Tiles of uninstalled apps (src/goneApps.ts, README R86) ---
  /** The keys of the JSON list `names` whose app the person uninstalled, as a JSON list. It can take some seconds. */
  uninstalledApps(names: string): Promise<string>;
  /**
   * JSON `{before, after}`: keys of the launcher data (web/launcher/src/goneApps.ts `DataChange`). On the UI thread, where
   * the pages write their keys: it writes `after` only when each key still holds its value in `before`. Answers
   * `stored`, `changed` (nothing written) or `none` (no layout yet).
   */
  changeLauncherData(json: string): Promise<string>;

  /**
   * The Android widget report (README R73, `WidgetsReport` of src/remote/protocol.ts) as JSON: the installed providers
   * with their size rules and the grid size of each widget pane. '' while the launcher does not run.
   */
  widgetReport(): Promise<string>;

  /** Florb's diagnostic log after the line `afterSeq` (Diagnostics.kt, README R69): JSON `[{seq, t, tag, text}]`. */
  readDiagnostics(afterSeq: number): Promise<string>;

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

  // --- Signed bundles of the launcher pages (LauncherBundles.kt, README R39). Each answers the status JSON. ---
  /** Checks the bundle file `text` from `address` natively, and stores it when it passes. */
  installLauncherBundle(address: string, text: string): Promise<string>;
  /** The layout names no bundle: the launcher goes back to the pages in the APK. */
  clearLauncherBundle(): Promise<string>;
  launcherBundleStatus(): Promise<string>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Florb');
