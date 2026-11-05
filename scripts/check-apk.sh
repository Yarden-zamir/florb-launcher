#!/usr/bin/env bash
# Fails when a release APK misses the native side of a TurboModule of this app.
# Why: a stale android/app/.cxx cache once built libappmodules.so without the app's codegen library
# (QuietLauncherSpecs), so `WebApps` was missing and the app crashed on startup.
set -euo pipefail
apk="${1:-android/app/build/outputs/apk/release/app-release.apk}"
spec=$(node -p "require('./package.json').codegenConfig.name")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unzip -q -o "$apk" 'lib/*/libappmodules.so' -d "$tmp"
status=0
for lib in "$tmp"/lib/*/libappmodules.so; do
  abi=$(basename "$(dirname "$lib")")
  # No `grep -q`: it exits early, `strings` gets SIGPIPE, and pipefail turns that into a failure.
  if [ "$(strings "$lib" | grep -c -F "${spec}_ModuleProvider")" -gt 0 ]; then
    echo "ok: $abi libappmodules.so has ${spec}_ModuleProvider"
  else
    echo "FAIL: $abi libappmodules.so has no ${spec}_ModuleProvider. Delete android/app/.cxx and build again." >&2
    status=1
  fi
done
exit $status
