# Release the APK and the icon packs

GitHub Actions builds the APK and deploys it, with the icon packs, to two public kitshn sites. A release needs no upload by hand. After the first deploy of each site, it needs no approval either.

| What | Address | Workflow | Runs when |
|---|---|---|---|
| The newest APK | https://florb.yarden-zamir.com/FlorbLauncher.apk | `.github/workflows/release.yml` | `android/app/build.gradle` changes on main, or by hand |
| The icon pack "Neo minimal" | https://florb-packs.yarden-zamir.com/florb-neo-minimal.json | `.github/workflows/packs.yml` | `packs/neo-minimal/pack.json` changes on main, or by hand |
| The sync server and the layout editor | https://florb-sync.yarden-zamir.com | `.github/workflows/kitshn.yml` | their files change on main, or by hand |

Each workflow deploys only its own app of `kitshn.recipe.ts`: `releases`, `packs` or `app`.

## Release an APK

1. Raise `versionCode` and `versionName` in `android/app/build.gradle`, and merge that change to main.
2. The release workflow builds the APK: `npm ci`, then `./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a`, then `scripts/check-apk.sh`. That script fails when the APK is larger than 16 MiB or misses the native code of a codegen module.
3. `scripts/release-site.mjs` fills `release/` from the APK. It reads the version from Gradle's `output-metadata.json`, so the files always match the APK.
4. The deploy job sends `release/` to the site `releases`, but only when the checks pass too: types, lint, Jest, the web tests and the Android unit tests (`.github/workflows/checks.yml`). The sync server deploys after the same checks, without the Android tests. When a check fails, the old version stays online.

To release the same version again, run the workflow by hand: Actions > release > Run workflow, on main.

`release/` holds:

| File | Content |
|---|---|
| `FlorbLauncher.apk` | The newest APK. Its address never changes. Browsers cache it for 5 minutes. |
| `FlorbLauncher-<versionName>.apk` | The same APK under its version. Browsers cache it for a year. |
| `latest.json` | `versionName`, `versionCode`, `sha256`, `size`, `commit`, `file` and `builtAt`, for a later in-app update check. |
| `index.html` | The version, the size, the SHA-256, the build date, the commit, and both download links. |
| `_headers` | `Content-Disposition: attachment` for the APKs, and the cache times above. |

The APK is signed with the debug keystore in the repo (`android/app/debug.keystore`), so CI needs no secret, and a phone installs each APK over the one before. A store release needs a private key (README, Known limits).

A pull request that changes `release.yml`, `release-site.mjs` or `check-apk.sh` runs only the build job, as proof. It never deploys. Download its artifact `florb-release` from the run to check the APK.

## The first deploy of each site

The first deploy of `releases` and of `packs` creates the card of that site. kitshn asks Yarden once per site:

1. Run the workflow on main (or let a push run it).
2. In the log of the step "kitshn deploy", open the `/ask/…` link.
3. Check the Room "Shared files" and the hostname, and approve. "Shared files" gives `everyone` view, so the site is public.
4. If the run does not go on by itself, rerun its failed deploy job.

Later deploys reuse the card and need no approval.

## Check a release

```sh
curl -fsS https://florb.yarden-zamir.com/latest.json
curl -fsSL -o /tmp/FlorbLauncher.apk https://florb.yarden-zamir.com/FlorbLauncher.apk
shasum -a 256 /tmp/FlorbLauncher.apk
curl -sSI https://florb.yarden-zamir.com/FlorbLauncher.apk
```

- `latest.json` shows the new `versionName` and `versionCode`.
- The SHA-256 of the download equals `sha256` in `latest.json`.
- The headers show `content-disposition: attachment`. curl sends no cookies, so a 200 also proves that the address needs no sign-in.
- With the Android SDK, `aapt2 dump badging /tmp/FlorbLauncher.apk` shows the same `versionCode` and `versionName`.

Then install the APK on the phone from https://florb.yarden-zamir.com/.

## Icon packs

`uv run packs/neo-minimal/make.py` writes `pack.json`. When that file changes on main, the packs workflow publishes it as `florb-neo-minimal.json`. The recipe copies only the pack JSON: never `apps.json` (the apps of a phone) or `make.py`. A phone downloads the pack again only when its `version` changes (README, Packs from an address).

## Signed bundles

Each APK carries its own launcher pages, and a bundle serves only the APK with its exact `versionCode` (`docs/bundles.md`, RB9). So a bundle built with an APK only repeats that APK's pages. The release workflow builds no bundle. Build one by hand only to fix the pages of the current APK before the next APK.

## Known limits

- The site holds only the newest release: each deploy replaces all of its files. `FlorbLauncher-<versionName>.apk` of an earlier version is gone after the next release. Revisit if old APKs must stay online.
- `check-apk.sh` fails above 16 MiB, as a guard against an accidental jump in size. A site file can be about 100 MiB. `android/app/build.gradle` still compresses native libraries (`useLegacyPackaging`) for the old 12 MiB upload path; revisit that, and this guard, when the APK needs more room.
