import { defineApp } from "kitshn";

// The remote control server of the launcher (server/worker.ts, docs/remote.md) and the layout editor (web/editor).
// Only `main` deploys. `runWorkerFirst` sends the editor files through the Worker, so the Access check covers them.
export default defineApp({
  "cf-app": {
    main: "server/worker.ts",
    compatibilityDate: "2026-10-01",
    build: "npm ci --ignore-scripts --no-audit --no-fund && npm run build:editor",
    assets: { folder: "web/editor/dist", runWorkerFirst: true },
    durableObjects: { STORE: "FlorbStore" },
    hostname: "florb-sync.yarden-zamir.com",
  },
});
