# Florb Launcher

Yarden is the only user. Read `README.md` for the requirements (R1…) and `docs/` for sync, bundles and releases.

## Safety

- Never sign an emulator in to the real sync server, and never write to its layout. A test device lacks Yarden's apps, so R86 would remove their tiles. Use `scripts/sync-dev-server.mjs`.
- Layouts that phones already store must open without loss. Add optional fields; do not rename or remove stored ones. A phone may hold edits that exist nowhere else.
- Do not change `versionCode`, `versionName` or the signing files unless your task is a release: a version change on main publishes an APK.

## Testing

- Test layout and page behavior first with `npm run test:web`. Use Android for lifecycle, task switching and native integration.
- Before a pull request: `npm run typecheck && npm run lint && npx jest`, `npm run test:web` for page changes, and `./gradlew :app:testDebugUnitTest` in `android/` for Kotlin changes.
- Android tools on bigMac: `JAVA_HOME=/opt/homebrew/opt/openjdk@21 ANDROID_HOME=$HOME/Library/Android/sdk`.

## Emulators

- Whoever starts an emulator stops it: at handback, and before a long build or wait. A brief for a device test says who does that. An idle headless emulator uses more than a full CPU core.
- Start it with a limit, so that a forgotten one ends by itself: `timeout 3h $ANDROID_HOME/emulator/emulator -avd <name> -port <port> -no-window -no-audio`.
- Stop only your own: `adb -s emulator-<port> emu kill`, then check that its process is gone. Never run `adb kill-server` or stop `netsimd`: the emulators of other agents use them too.

## Code

- Prefer the shortest code that a reader understands at once. Delete dead code, one-time converters that already ran, and comments that repeat the code. Keep comments that give a reason or a platform limit.
- Keep a defect fix and its test together. State the requirement number when behavior of a requirement changes, and edit only its row in the README.
