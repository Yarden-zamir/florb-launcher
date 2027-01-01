#!/usr/bin/env node
// Browser checks of the built launcher pages (web/launcher/dist) in headless Chromium: page logic and layout that need
// no phone. The bundle loader, the native request filter and touches across native and web views stay emulator checks.
//
//   npm run build:web && node scripts/web-checks.mjs
//   CHECKS=<text> runs only the checks whose name holds the text; JOBS=1 runs one at a time.
//
// scripts/web-checks/ has the checks by topic, and lib.mjs what they share.
import { runChecks } from './web-checks/lib.mjs';
import './web-checks/grid.mjs';
import './web-checks/folders.mjs';
import './web-checks/touch.mjs';
import './web-checks/carry.mjs';
import './web-checks/search.mjs';
import './web-checks/sheet.mjs';
import './web-checks/start.mjs';
import './web-checks/portals.mjs';
import './web-checks/canvas.mjs';
import './web-checks/profiles.mjs';
import './web-checks/polish.mjs';
import './web-checks/private.mjs';

await runChecks();
