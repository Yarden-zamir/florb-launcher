# Signed bundles of the launcher pages

A signed bundle updates the launcher pages (the grid, the app list and search: `web/launcher`) without a new APK (README R39).

## Requirements

- RB1. A bundle is one JSON file: `{"florbBundle": 1, "payload": "<JSON text>", "signature": "<128 hex digits>"}`. The payload is `{"florbBundle": 1, "version": "<1 to 40 characters>", "minAppVersionCode": <whole number>, "sequence": <whole number>, "files": {"<path>": "<file text>"}}`.
- RB2. The signature is Ed25519 over the UTF-8 bytes of the payload text. The phone checks it with the public key in the APK (`LauncherBundles.PUBLIC_KEY`). `bin/bundle-lib.mjs` has the same key, and `__tests__/bundle.test.ts` checks that both are the same.
- RB3. The phone refuses a bundle when the signature does not match, when `minAppVersionCode` is higher than the app's version code, when `sequence` is lower than the highest that the phone took (RB8), when a path is not plain (ASCII letters, digits, `.`, `_`, `-` and `/`, with no `.` or `..` segment), when `grid.html`, `drawer.html`, `search.html`, `sheet.html` or `canvas.html` is missing, or when the file is larger than 8 000 000 characters or has more than 300 files.
- RB4. The native side makes every check (`LauncherBundles.kt`). JavaScript only downloads the file (`src/launcherBundle.ts`: https only, no cookies, 20 seconds).
- RB5. A refused bundle never loads. The launcher keeps the pages that it loads now, and Settings > Launcher pages shows the address and the reason.
- RB6. A bundle that passes serves `/launcher/` in place of the APK's copy, never a mix. It takes over when the launcher leaves the screen. When the app updates to a version code below the bundle's `minAppVersionCode`, the phone loads the APK's pages again.
- RB7. The phone downloads the bundle when the launcher starts, when `settings.launcherBundle` changes, and on Settings > Launcher pages > Check the bundle again. The same file a second time changes nothing.
- RB8. Rollback guard: `sequence` is a whole number from 1 to 2 147 483 647 in the signed payload. The phone keeps the highest `sequence` that it took, and refuses a bundle with a lower one, with the reason in Settings. An equal `sequence` passes: it is the same release. The phone keeps the highest `sequence` also when the layout drops the bundle address. Thus a person who controls the layout or the address cannot bring back an old signed bundle with a known bug. Known limit: a new install or "Clear storage" of the app starts again from 0.

`__tests__/bundle.test.ts`, `LauncherBundlesTest.kt` and `Ed25519Test.kt` check RB1 to RB3 and RB8 with a throwaway key. `scripts/make-bundle-fixtures.mjs` makes the fixtures in `android/app/src/test/resources` with `bin/bundle-lib.mjs`, and both test files read them, so both sides read one format.

## The signing key

- Private key: `~/.config/florb/bundle-signing-key.pem` (mode 600) on Yarden's Mac. Never copy, print, commit or upload it.
- Public key: `~/.config/florb/bundle-signing-key.pub.pem`. Its raw 32 bytes are `LauncherBundles.PUBLIC_KEY`.
- Sequence: `~/.config/florb/bundle-sequence.txt` holds the highest `sequence` that the tool signed (RB8). Do not lower it.
- A new key needs a new APK: change `PUBLIC_KEY` in `LauncherBundles.kt` and `bin/bundle-lib.mjs` together.

## Build, check and publish a bundle

Run these in a checkout of the commit to ship.

1. Build the pages: `npm ci && npm run build:web`.
2. Sign them: `bin/florb-bundle.mjs build --out /tmp/florb-launcher.bundle.json`. The tool reads the private key from its default place. The version is `<versionName>+<commit>`, and `minAppVersionCode` is the `versionCode` of `android/app/build.gradle`. The `sequence` is one more than the number in `bundle-sequence.txt`. Use `--version`, `--min-app` and `--sequence` to change them. Set `--min-app` to the oldest app that has every bridge message that the pages use.
3. Check it: `bin/florb-bundle.mjs verify /tmp/florb-launcher.bundle.json`.
4. Publish the file at a public https address, for example as a kitshn file. The phone sends no cookies, so the address must not need a sign-in.
5. Name it in the layout (`docs/remote.md`):

```sh
R=bin/florb-remote.mjs
$R get --out /tmp/f.json
jq '.config.settings.launcherBundle = "https://<address>?v=<version>"' /tmp/f.json > /tmp/f2.json
$R put /tmp/f2.json
```

Change the address (for example `?v=<version>`) for every new bundle, so the phone downloads it at once. To go back to the pages in the APK, delete `settings.launcherBundle`.
