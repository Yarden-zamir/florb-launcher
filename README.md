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

## Use

- Tap an app to open it.
- Tap the star, or long-press an app, to add or remove a favorite. Favorites show above the search box.
- Type in the search box. Press Enter to open the first match. Back clears the search.

## Install and test

1. Copy `QuietLauncher-release-arm64.apk` to the phone.
2. Open the file and allow installs from that app if Android asks.
3. Open Quiet Launcher. Check the app list, search, favorites and app launch.
4. Close and reopen it. The favorites stay.
5. Tap "Make Quiet Launcher my Home" and confirm. Press the Home button. Quiet Launcher shows.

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
cd android && ANDROID_HOME=~/Library/Android/sdk ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Output: `android/app/build/outputs/apk/release/app-release.apk`.

## Known limits

- The release APK is signed with the React Native debug keystore. This is good for side-loading tests. A Play Store release needs a private release key.
- The APK contains arm64-v8a only. Remove `-PreactNativeArchitectures` to build all ABIs for older 32-bit phones.
- `QUERY_ALL_PACKAGES` is required to list apps. Google Play asks for a justification for this permission.
