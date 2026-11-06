# Florb Launcher

An Android home screen with app grids, resizable folders, an app list and full websites as pages, on a map of pages that you design. React Native 0.88 and TypeScript for the launcher screens, with a small native layer for paging and web pages.

It is a normal Home app: no kiosk mode, no lock task, no device admin.

## Features

| Requirement | Where |
|---|---|
| R1. Normal Home app, no lockdown | `android/app/src/main/AndroidManifest.xml` (HOME intent filter only) |
| R2. A map of pages: each page sits at x, y; Home is 0, 0 | `config.ts` (`PageSpec.at`), `LauncherPager.kt` |
| R3. Page kinds: app grid, app list, website | `config.ts` (`PageSpec`) |
| R4. Swipe along a row or a column; pages follow the finger and never stop halfway | `LauncherPager.kt`, `PagerGestures.kt` |
| R5. App grid with icons and folders; folders span any size up to the grid (1 × 2, 2 × 1, 3 × 3, …) and scroll their apps when they overflow | `ui/GridPage.tsx`, `grid.ts` |
| R6. Long-press and drag: move tiles, drop an app on an app for a folder, drop on a folder to add, drag apps out of folders, the dock, remove | `ui/GridPage.tsx` |
| R7. Resize folders with a corner handle | `ui/GridPage.tsx` (Resize in the folder menu) |
| R8. App list with search, hide and rename | `ui/DrawerPage.tsx`, settings |
| R9. Any website as a page, with sessions that stay, sign-in pages inside, other links outside | `SitePageView.kt`, `SitePage.kt` |
| R10. Settings screen for everything, live | `settings/SettingsScreen.tsx` |
| R11. Swipe down: the page above, else notifications (app pages) or refresh (websites) | `LauncherPager.kt`, `MainActivity.kt` |
| R12. Back and Home always lead to Home | `MainActivity.kt` |
| R13. Starting layout copied from the previous launcher, with Groceries, the work digest and Riffle as website pages | `seed.ts` |
| R14. Backup and restore of the whole layout as text | settings, `config.ts` (`parseConfig`) |
| R15. Remote control: a sync server keeps the layout in step with the phone, and agents read and change it; the phone also sends its app list | [`docs/remote.md`](docs/remote.md) |
| R16. Icon packs: Florb packs (JSON) and installed Android icon pack apps; a bad icon falls back to the app's own icon | `iconPack.ts`, `icons.ts`, `IconPacks.kt`, `settings/IconSettings.tsx` |
| R19. A Florb pack can have an https address in the layout (`settings.iconPackSources`). The phone downloads it when it is missing or has another version, so the sync server can install a pack | `iconPack.ts` (`downloadPack`), `icons.ts` |
| R17. Change the icon of one app: an icon from the active pack, or the original | `ui/IconPicker.tsx` |
| R18. Share the list of installed apps (name and package name) as the input for a custom icon pack | settings > Apps, `iconPack.ts` (`appList`) |

## Use

- **Pages.** Home is the starting page. Swipe sideways or up and down to the next page on the map. The dots above the dock show the map.
- **Apps.** Tap to open. Long-press for shortcuts, App info, Uninstall and Remove. Keep holding and move to drag.
- **Folders.** Drop an app on another app. A small folder opens on tap. A larger folder shows its apps and scrolls them. Long-press a folder, then Resize, and drag the corner handle. Tap the folder name to rename it.
- **Dock.** Drag apps into the bottom row.
- **App list.** Search, then press Enter to open the first match. Long-press for Add to Home and Hide.
- **Icons.** Settings > Icons: pick an icon pack, or import a Florb icon pack. Long-press an app > Change icon to pick one icon.
- **Settings.** Long-press an empty area of an app grid, or tap ⚙ in the app list.
- **Remote control.** Settings > Remote control. Turn it on, then Sign in. If the server has another layout, pick the layout to keep. Change the layout from a computer with `bin/florb-remote.mjs` ([`docs/remote.md`](docs/remote.md)).
- **Websites.** In a browser, Share a page and pick "Add to Florb Launcher". Or tap an empty cell in Settings > Pages > Add website.

## Websites

A website page is a full browser view with its own cookies and storage. Sign-ins stay after restarts.

- Pages on the site's own hosts load in the page. Sign-in pages (`signInHosts`, for example `github.com` and `*.cloudflareaccess.com`) load in the page with a dark address bar. Check the address before you type a password. Tap the bar to cancel.
- Every other link opens in the browser or the matching app.
- The page can report only where it scrolls and its theme colour. It cannot open apps or read launcher data. The web view opens no local files.

Known limits, from Android and the sites, not from Florb:

- Google sign-in refuses embedded browsers. A site that offers only "Sign in with Google" cannot sign in inside a page.
- Passkeys do not work inside an embedded browser unless the site's domain lists this app in `/.well-known/assetlinks.json`. Cloudflare Access runs its passkey check on Cloudflare's own domain, so a site that needs an Access passkey cannot finish sign-in inside a page. Email codes and GitHub sign-in work.

## Icon packs

Florb uses two kinds of icon packs:

- **Android icon pack apps.** Packs for Nova, Lawnchair and ADW (an `appfilter.xml` in the app). Install one from a store. It shows in Settings > Icons.
- **Florb icon packs.** One JSON document. Paste it, or its https address, in Settings > Icons and tap Import icon pack.

An app gets its icon in this order (`resolveIcon` in `src/iconPack.ts`):

1. The user picked "Original icon" for the app: the app's own icon.
2. The user picked an icon for the app, and that icon draws.
3. The active pack has an icon for the app.
4. The active pack has a fallback: the app's own icon in the pack's style.
5. The app's own icon.

An icon that does not draw (a bad image, a failed download) is left out, and the next step applies.

### Packs from an address

A pack imported from an https address keeps that address in `settings.iconPackSources`. An agent can also write an address there through the sync server. The phone downloads each listed pack when the address list changes and when the launcher starts. It stores the pack when it is missing or its `version` differs. Change `version` with every change of a pack. To make phones download a new version at once, also change the address, for example with `?v=<version>`. The download (`downloadPack` in `src/iconPack.ts`):

- uses https only, also after redirects, and sends no cookies;
- stops after 20 seconds, and refuses a body larger than the pack size limit;
- checks every rule of the pack format, and refuses a pack whose `id` differs from the listed id.

A pack image at an https address follows the existing image rules (at most 2 MiB).

### Packs in this repo

- `packs/neo-minimal/`: "Neo minimal", flat tiles in the tick3d neo-brutalism style. Every app in `apps.json` (the output of Share app list) gets a drawing from `ICONS` or a monogram; other apps get the fallback tile. `uv run packs/neo-minimal/make.py` writes `pack.json` and `preview.html`.

### Make a Florb icon pack

1. On the phone, open Settings > Apps > Share app list. Send the list to the pack maker.
2. Make the pack JSON from the list. Use the package names as keys of `icons`.
3. Put the JSON at an https address, or paste it in Settings > Icons.

The app list:

```json
{ "florbAppList": 1, "apps": [{ "label": "Chrome", "packageName": "com.android.chrome" }] }
```

The pack:

```json
{
  "florbIconPack": 1,
  "id": "paper",
  "name": "Paper",
  "version": "1.0",
  "icons": {
    "com.android.chrome": "data:image/svg+xml;base64,PHN2Zy4uLg==",
    "com.whatsapp": "https://example.com/icons/whatsapp.png"
  },
  "extras": { "chrome dark": "data:image/png;base64,iVBORw0KGgo..." },
  "fallback": { "background": "data:image/svg+xml;utf8,%3Csvg...%3E", "mask": null, "overlay": null, "scale": 0.7 }
}
```

| Field | Rule |
|---|---|
| `florbIconPack` | Always `1`: the format version. |
| `id` | 1 to 40 lower-case letters, digits and dashes. Import a pack with the same id to replace it. |
| `name`, `version` | Text. Settings shows them. |
| `icons` | Icon by package name. Required, can be empty. |
| `extras` | Optional. More icons by any name (up to 100 characters). "Change icon" offers them. A name cannot also be an `icons` key. |
| `fallback` | Optional. How apps that are not in `icons` look: the app's own icon at `scale` (0.3 to 1), over `background`, under `overlay`. With `mask`, the app's icon shows only where the mask is opaque. At least one of the three images. |

An icon image is one of:

- `https://…` to a PNG, WebP, JPEG or SVG file of at most 2 MiB. Florb downloads it once.
- `data:image/png;base64,…`, `data:image/webp;base64,…` or `data:image/jpeg;base64,…`.
- `data:image/svg+xml;base64,…`, or `data:image/svg+xml;utf8,…` with the SVG percent-encoded.

Florb draws each icon as a 192 × 192 square. Give each SVG a `viewBox` and make it square. Florb clips the icon to the icon shape of Settings > App grid. For the least clipping, set Icon shape to square.

Limits: the JSON is at most 10 000 000 characters, with at most 3000 icons, and one image is at most 1 000 000 characters. For a large pack, use https images. `src/iconPack.ts` (`parseIconPack`) checks every rule and names the first problem.

## Return to your original launcher

1. Settings > Home app > Switch back to the original launcher.
2. Or Android Settings > Apps > Default apps > Home app.
3. Or uninstall Florb Launcher.

## Develop

Requires Node 22.11 or later, JDK 17 or later, and the Android SDK (platform 37, NDK 27.1).

```sh
npm ci
npm run typecheck && npx eslint . && npx jest
cd android && ANDROID_HOME=~/Library/Android/sdk ./gradlew :app:testDebugUnitTest :app:assembleRelease -PreactNativeArchitectures=arm64-v8a && cd ..
scripts/check-apk.sh
```

`scripts/check-apk.sh` fails when the APK misses the native side of a codegen module. If it fails, delete `android/app/.cxx` and build again. A stale `.cxx` cache once shipped a build that crashed on startup.

How it fits together:

- `MainActivity.kt` builds a `LauncherPager` from the page map of the configuration. App grids and the app list are React Native surfaces ("FlorbPage" in `src/roots.tsx`), one per page. Websites are native `SitePageView`s.
- The configuration (`src/config.ts`) is one JSON document stored by the native side (`FlorbModule.kt`). JavaScript owns its schema; the native side reads the page map.
- `PagerGestures.kt` decides who owns a gesture after the touch slop. Scroll views under the finger keep it (native and React Native answer at once, web pages report their scroll areas ahead of time). An icon drag holds the pager through `Florb.holdPager`.

## Known limits

- The release APK is signed with the React Native debug keystore, which is fine for side-loading. A store release needs a private key.
- arm64-v8a only. Remove `-PreactNativeArchitectures` to build all ABIs.
- No widgets, by choice.
- Icon packs are stored on the phone, not in the backup. The backup keeps the pack choice, the picked icons and the address of each pack that came from an address. After a restore, the phone downloads those packs again. Import a pasted pack again by hand.
- Android icon packs: Florb reads `appfilter.xml`, `drawable.xml`, `iconback`, `iconmask`, `iconupon` and `scale`. Calendar icons that change by date and themed (monochrome) icons are not supported.
- Icons are dragged within one page; to move an app to another page, use the app list's "Add to Home" or drag it out and add it there.
