import { defineApp } from "kitshn";

// The remote control server of the launcher (server/worker.ts, docs/remote.md). Only `main` deploys.
export default defineApp({
  worker: {
    main: "server/worker.ts",
    compatibilityDate: "2026-10-01",
    durableObjects: { STORE: "FlorbStore" },
  },
  deploy: [{ on: "push", branch: "main", name: "prod", address: ["florb-sync.yarden-zamir.com"] }],
});
