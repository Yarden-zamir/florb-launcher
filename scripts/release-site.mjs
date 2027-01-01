#!/usr/bin/env node
// Fills release/, the folder of the kitshn site `releases` (kitshn.recipe.ts, docs/release.md), from the release APK
// that Gradle built. The version comes from Gradle's output-metadata.json, so the files always match the APK.
// Run from the repo root after `./gradlew :app:assembleRelease`. Optional argument: the APK folder.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const apkDir = process.argv[2] ?? "android/app/build/outputs/apk/release";
const out = "release";

const metadata = JSON.parse(readFileSync(join(apkDir, "output-metadata.json"), "utf8"));
const elements = metadata.elements ?? [];
if (metadata.variantName !== "release" || elements.length !== 1 || (elements[0].filters ?? []).length !== 0) {
  throw new Error(`${apkDir}/output-metadata.json must describe one universal release APK.`);
}
const { versionCode, versionName, outputFile } = elements[0];
if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error(`Bad versionCode: ${versionCode}`);
// versionName goes into a file name and a URL.
const nameChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-";
if (typeof versionName !== "string" || versionName === "" || [...versionName].some((c) => !nameChars.includes(c))) {
  throw new Error(`versionName ${JSON.stringify(versionName)} must use only letters, digits, ".", "_" and "-".`);
}

const apk = join(apkDir, outputFile);
const bytes = readFileSync(apk);
const size = bytes.length;
const sha256 = createHash("sha256").update(bytes).digest("hex");
const commit = process.env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const builtAt = new Date().toISOString();
const versioned = `FlorbLauncher-${versionName}.apk`;

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
copyFileSync(apk, join(out, "FlorbLauncher.apk"));
copyFileSync(apk, join(out, versioned));

const latest = { versionName, versionCode, sha256, size, commit, file: versioned, builtAt };
writeFileSync(join(out, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);

// The edge applies only Content-Disposition: attachment, Cache-Control and Access-Control-Allow-Origin.
writeFileSync(
  join(out, "_headers"),
  [
    "/FlorbLauncher.apk",
    "  Content-Disposition: attachment",
    "  Cache-Control: public, max-age=300",
    "/FlorbLauncher-*.apk",
    "  Content-Disposition: attachment",
    "  Cache-Control: public, max-age=31536000, immutable",
    "/latest.json",
    "  Cache-Control: public, max-age=300",
    "  Access-Control-Allow-Origin: *",
    "/",
    "  Cache-Control: public, max-age=300",
    "/index.html",
    "  Cache-Control: public, max-age=300",
    "",
  ].join("\n"),
);

const html = (text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const megabytes = (size / 1_000_000).toFixed(2);
const shortCommit = commit.slice(0, 12);
writeFileSync(
  join(out, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Florb Launcher ${html(versionName)}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect x='7' y='7' width='55' height='55' rx='9' fill='%2319191b'/%3E%3Crect x='2.5' y='2.5' width='55' height='55' rx='9' fill='%23FFE14D' stroke='%2319191b' stroke-width='3'/%3E%3Crect x='13' y='13' width='9.5' height='9.5' rx='2' fill='%23C4B5FD' stroke='%2319191b' stroke-width='2.6'/%3E%3Crect x='25.5' y='13' width='9.5' height='9.5' rx='2' fill='%23FF9FB2' stroke='%2319191b' stroke-width='2.6'/%3E%3Crect x='38' y='13' width='9.5' height='9.5' rx='2' fill='%235CC8FF' stroke='%2319191b' stroke-width='2.6'/%3E%3Crect x='13' y='25.5' width='9.5' height='9.5' rx='2' fill='%23C4B5FD' stroke='%2319191b' stroke-width='2.6'/%3E%3Crect x='25.5' y='25.5' width='9.5' height='9.5' rx='2' fill='%236EE7A0' stroke='%2319191b' stroke-width='2.6'/%3E%3Crect x='13' y='38' width='9.5' height='9.5' rx='2' fill='%23C4B5FD' stroke='%2319191b' stroke-width='2.6'/%3E%3C/svg%3E">
<style>
  :root { color-scheme: light dark; --ink: #000; --paper: #fffdf5; --accent: #ffe14d; }
  @media (prefers-color-scheme: dark) { :root { --ink: #f5f5f5; --paper: #161616; --accent: #6c5ce7; } }
  body { margin: 0; padding: 24px 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 640px; margin: 0 auto; }
  h1 { margin: 0 0 16px; font-size: 28px; }
  a.button { display: inline-block; padding: 12px 18px; border: 2px solid var(--ink); background: var(--accent);
    color: inherit; font-weight: 700; text-decoration: none; box-shadow: 3px 3px 0 var(--ink); }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 24px 0; }
  dt { font-weight: 700; }
  dd { margin: 0; overflow-wrap: anywhere; }
  code { font: 13px/1.4 ui-monospace, monospace; }
</style>
</head>
<body>
<main>
<h1>Florb Launcher ${html(versionName)}</h1>
<p><a class="button" href="FlorbLauncher.apk">Download the newest APK</a></p>
<p>This version only: <a href="${html(versioned)}">${html(versioned)}</a></p>
<dl>
  <dt>Version</dt><dd>${html(versionName)} (code ${versionCode})</dd>
  <dt>Size</dt><dd>${megabytes} MB (${size} bytes)</dd>
  <dt>SHA-256</dt><dd><code>${sha256}</code></dd>
  <dt>Built</dt><dd>${html(builtAt)}</dd>
  <dt>Commit</dt><dd><code>${html(shortCommit)}</code></dd>
</dl>
<p>Check a download: <code>shasum -a 256 FlorbLauncher.apk</code> must print the SHA-256 above. <a href="latest.json">latest.json</a> has the same data.</p>
</main>
</body>
</html>
`,
);

console.log(`release/: ${versionName} (code ${versionCode}), ${size} bytes, sha256 ${sha256}, commit ${shortCommit}`);
