# Quiet Launcher

A calm Android home screen. React Native 0.88 + TypeScript, built on [react-native-launcher-kit](https://github.com/louaySleman/react-native-launcher-kit) (MIT).

It is a normal home app. It has no kiosk mode, no lock task and no device admin. You can leave it at any time.

## Features

| Requirement | Where |
|---|---|
| R1. Normal home launcher, no lockdown | `android/app/src/main/AndroidManifest.xml` (HOME intent filter only) |
| R2. React Native, TypeScript, launcher-kit | `src/launcher.ts` |
| R3. Installed app list | `loadApps` in `src/launcher.ts` |
| R4. Search by name or package | `filterApps` in `src/apps.ts` |
| R5. Persistent favorites | `src/favoritesStore.ts` (AsyncStorage) |
| R6. Launch on tap | `launchApp` in `src/launcher.ts` |
| R7. Become the default home app | "Make Quiet Launcher my Home" button |
| R8. Return to the original launcher | "Switch back to original launcher" button |
| R9. Websites as launcher pages left of Home (Groceries) | `SitePage.kt`, `SitePageView.kt`, `LauncherPager.kt`, `MainActivity.kt` |

## Use

- Tap an app to open it.
- Tap the star, or long-press an app, to add or remove a favorite. Favorites show above the search box.
- Type in the search box. Press Enter to open the first match. Back clears the search.

## Site pages

Websites show as launcher pages to the left of Home, like a feed page. Groceries (https://grocries.yarden-zamir.com) is the first one. Add more in `SitePage.ALL` in `android/app/src/main/java/com/yardenzamir/quietlauncher/SitePage.kt`.

- On Home, swipe right to open the site page. On the site page, swipe left to go back to Home. The pages follow the finger in both directions. A fling turns the page. A slow release goes to the nearest page.
- A sideways swipe on content that scrolls sideways (for example the sales strip) scrolls that content. At the end of that content, the swipe turns the page.
- Back goes back inside the site (closes a dialog, returns to the last tab). At the start of the site, Back goes to Home. The Home button always goes to Home.
- Cookies and site storage stay on the phone. A sign-in stays after you close the launcher or restart the phone.
- Sign-in pages (`signInHosts`, for Groceries `github.com`) open in the site page with a dark address bar on top. Check the address before you type a password. Tap the bar to cancel the sign-in.
- All other addresses, for example Shufersal product pages and the checkout, open in the browser or in the matching app.
- The site page can only report where its content scrolls sideways. It cannot open apps or read launcher data, and the web view does not open local files.

How it works: `MainActivity` puts the React Native Home screen into a native `LauncherPager`, next to one native `SitePageView` (a WebView) for each site page. `PagerGestures` decides who owns a gesture after the touch slop: vertical moves and sideways content stay with the page, clear sideways moves turn the page. The site page reports its sideways areas after each scroll and DOM change, so this decision never waits for the page.

## Install and test

1. Copy `QuietLauncher-release-arm64.apk` to the phone.
2. Open the file and allow installs from that app if Android asks.
3. Open Quiet Launcher. Check the app list, search, favorites and app launch.
4. Swipe right on Home to open Groceries. Drag slowly, hold, and drag back: the pages follow the finger. Sign in with GitHub, change an item, press Home, and swipe right again. You stay signed in and the change stays.
5. Close and reopen Quiet Launcher. The favorites stay.
6. Tap "Make Quiet Launcher my Home" and confirm. Press the Home button. Quiet Launcher shows.

## Return to your original launcher

Use the first option that works:

1. In Quiet Launcher, tap "Switch back to original launcher". Pick your original launcher in the Home app list.
2. Open Settings > Apps > Default apps > Home app. Pick your original launcher. The exact path differs by phone brand.
3. Uninstall Quiet Launcher: Settings > Apps > Quiet Launcher > Uninstall. Android then uses the original launcher again. With a computer: `adb uninstall com.yardenzamir.quietlauncher`.

## Develop

Requires Node 22.11 or later, JDK 17 or later, and the Android SDK (platform 37, NDK 27.1).

```sh
npm ci
npx tsc --noEmit && npx eslint . && npx jest
cd android && ./gradlew :app:testDebugUnitTest && cd ..
cd android && ANDROID_HOME=~/Library/Android/sdk ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Output: `android/app/build/outputs/apk/release/app-release.apk`.

Check the APK before you share it:

```sh
scripts/check-apk.sh
```

The script fails when `libappmodules.so` misses the native side of the app's own TurboModules. If it fails, delete `android/app/.cxx` and build again. A stale `.cxx` cache from before `codegenConfig` caused the startup crash of 1.1.

## Known limits

- The release APK is signed with the React Native debug keystore. This is good for side-loading tests. A Play Store release needs a private release key.
- The APK contains arm64-v8a only. Remove `-PreactNativeArchitectures` to build all ABIs for older 32-bit phones.
- `QUERY_ALL_PACKAGES` is required to list apps. Google Play asks for a justification for this permission.
- Passkey sign-in does not work inside the web view. On the GitHub page, use the password and two-factor code, or GitHub Mobile.
- The web view and Chrome do not share cookies. You sign in to Groceries once inside Quiet Launcher, even when Chrome is signed in.
