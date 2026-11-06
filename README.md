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

## Use

- **Pages.** Home is the starting page. Swipe sideways or up and down to the next page on the map. The dots above the dock show the map.
- **Apps.** Tap to open. Long-press for shortcuts, App info, Uninstall and Remove. Keep holding and move to drag.
- **Folders.** Drop an app on another app. A small folder opens on tap. A larger folder shows its apps and scrolls them. Long-press a folder, then Resize, and drag the corner handle. Tap the folder name to rename it.
- **Dock.** Drag apps into the bottom row.
- **App list.** Search, then press Enter to open the first match. Long-press for Add to Home and Hide.
- **Settings.** Long-press an empty area of an app grid, or tap ⚙ in the app list.
- **Remote control.** Settings > Remote control. Turn it on, then Sign in. Change the layout from a computer with `bin/florb-remote.mjs` ([`docs/remote.md`](docs/remote.md)).
- **Websites.** In a browser, Share a page and pick "Add to Florb Launcher". Or tap an empty cell in Settings > Pages > Add website.

## Websites

A website page is a full browser view with its own cookies and storage. Sign-ins stay after restarts.

- Pages on the site's own hosts load in the page. Sign-in pages (`signInHosts`, for example `github.com` and `*.cloudflareaccess.com`) load in the page with a dark address bar. Check the address before you type a password. Tap the bar to cancel.
- Every other link opens in the browser or the matching app.
- The page can report only where it scrolls and its theme colour. It cannot open apps or read launcher data. The web view opens no local files.

Known limits, from Android and the sites, not from Florb:

- Google sign-in refuses embedded browsers. A site that offers only "Sign in with Google" cannot sign in inside a page.
- Passkeys do not work inside an embedded browser unless the site's domain lists this app in `/.well-known/assetlinks.json`. Cloudflare Access runs its passkey check on Cloudflare's own domain, so a site that needs an Access passkey cannot finish sign-in inside a page. Email codes and GitHub sign-in work.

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
- Icons are dragged within one page; to move an app to another page, use the app list's "Add to Home" or drag it out and add it there.
