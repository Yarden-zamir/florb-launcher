import { cfApp, defineApps, site } from "kitshn";

// Three cards, each deployed by its own workflow (docs/release.md):
// - `app`: the remote control server of the launcher (server/worker.ts, docs/remote.md) and the layout editor
//   (web/editor). Only `main` deploys. `runWorkerFirst` sends the editor files through the Worker, so the Access check
//   covers them. Workflow: .github/workflows/kitshn.yml.
// - `releases`: the APK at florb.<zone>. It has no build: the release workflow builds the APK and hands this folder
//   to the deploy as the artifact `florb-release` (scripts/release-site.mjs).
// - `packs`: the Florb icon packs at florb-packs.<zone>. The build copies only the pack JSON: never `apps.json`, which
//   lists the installed apps of a phone, and never `make.py`. Workflow: .github/workflows/packs.yml.
// "Public apps" gives `everyone` view, so both sites are public. Later deploys need no approval (docs/release.md).
export default defineApps({
  app: cfApp({
    main: "server/worker.ts",
    compatibilityDate: "2026-10-01",
    build: "npm ci --ignore-scripts --no-audit --no-fund && npm run build:editor",
    assets: { folder: "web/editor/dist", runWorkerFirst: true },
    durableObjects: { STORE: "FlorbStore" },
    hostname: "florb-sync",
  }),
  releases: site({ output: "release", hostname: "florb", suggest: { room: "Public apps" } }),
  packs: site({
    output: "packs-site",
    build: [
      "rm -rf packs-site && mkdir packs-site",
      "cp packs/neo-minimal/pack.json packs-site/florb-neo-minimal.json",
      // Icons for every other app that Lawnicons knows, in files next to the pack (README, Icon packs).
      "node packs/neo-minimal/catalog.mjs packs-site",
      // A short cache: the address stays the same when the pack changes. Pages may read the pack across origins.
      "printf '/*.json\\n  Cache-Control: public, max-age=300\\n  Access-Control-Allow-Origin: *\\n' > packs-site/_headers",
    ].join(" && "),
    hostname: "florb-packs",
    suggest: { room: "Public apps" },
  }),
});
