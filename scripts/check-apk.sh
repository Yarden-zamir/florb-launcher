#!/usr/bin/env bash
# Fails when a release APK is larger than 12 MiB, or misses the native code of a dependency that uses React Native codegen.
# Why: a stale android/app/.cxx cache once built libappmodules.so without a codegen library, so a native module
# was missing and the app crashed on startup (1.1). Delete android/app/.cxx after you add or remove such a dependency.
set -euo pipefail
apk="${1:-android/app/build/outputs/apk/release/app-release.apk}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unzip -q -o "$apk" 'lib/*' -d "$tmp"
# One text file with the strings of every native library, per ABI. No `grep -q` on a pipe: with pipefail, the
# early exit of grep fails the pipe.
specs=$(node -e '
  const own = require("./package.json").codegenConfig?.name;
  if (own) console.log(own);
  const deps = Object.keys(require("./package.json").dependencies);
  for (const dep of deps) {
    const name = JSON.parse(require("fs").readFileSync(`node_modules/${dep}/package.json`, "utf8")).codegenConfig?.name;
    if (name) console.log(name);
  }')
status=0
# 12 MiB (12.58 MB): the APK limit of build.gradle (`useLegacyPackaging`). The release site takes larger files, so
# raise this on purpose, not by accident.
max_bytes=12582912
size=$(wc -c < "$apk" | tr -d ' ')
if [ "$size" -gt "$max_bytes" ]; then
  echo "FAIL: the APK has $size bytes, more than $max_bytes (12 MiB)." >&2
  status=1
else
  echo "ok: the APK has $size bytes (limit $max_bytes)"
fi
for abi_dir in "$tmp"/lib/*/; do
  abi=$(basename "$abi_dir")
  strings "$abi_dir"*.so > "$tmp/strings-$abi.txt"
  for spec in $specs; do
    if [ "$(grep -c -F "$spec" "$tmp/strings-$abi.txt")" -gt 0 ]; then
      echo "ok: $abi has $spec"
    else
      echo "FAIL: $abi has no $spec. Delete android/app/.cxx and build again." >&2
      status=1
    fi
  done
done
exit $status
