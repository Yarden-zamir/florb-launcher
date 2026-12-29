# Remote control

Change the launcher from a computer, by hand or through an agent. The phone and the sync server keep one launcher configuration in step. The phone also sends its list of installed apps and its Android widget providers.

## Parts

| Part | File | Job |
|---|---|---|
| Sync server | `server/worker.ts`, `server/api.ts` | A kitshn Worker app with one Durable Object. It stores the configuration, its history, the app list, the widget report and the phone's diagnostic log. |
| Access check | `server/access.ts` | Verifies the Cloudflare Access token on each request. |
| Rules | `src/remote/protocol.ts` | The message types, the validation and the conflict rule. The server and the tests use this one copy. |
| Phone sync | `src/remote/sync.ts`, `src/remote/runtime.ts` | One sync step, and the loop that runs it. |
| Live updates | `server/live.ts`, `src/remote/live.ts` | The WebSocket that tells the phone and the editor about each change (RC22 to RC25). |
| Phone settings | `src/settings/RemoteSection.tsx` | Settings > Remote control. |
| Phone sign-in | `SignInActivity.kt`, `SignInLink.kt`, `server/phone.ts` | The Access login in the browser, and the way back to Florb. |
| Agent CLI | `bin/florb-remote.mjs` | Read and write the configuration, and read the diagnostic log, from a computer. |
| Diagnostic log | `Diagnostics.kt`, `web/launcher/src/ui/iconCheck.ts` | Florb's diagnostic lines on the phone (README R69). |
| Layout editor | `web/editor/` | A web page at `/editor/` to change the layout with the mouse (see "Layout editor"). |
| Dev server | `scripts/sync-dev-server.mjs` | The sync server on your computer, with a stand-in for Access and the editor files. |

## Requirements

- RC1. The server stores the configuration with a revision number. Each accepted write adds 1.
- RC2. Every configuration passes `validateConfig` (`src/config.ts`) on the server before it is stored, and again on the phone before it is applied. The native side parses it a third time before it stores it (`LayoutStore.kt`, README R88). A bad configuration never replaces a good one. Fields that the reader does not know stay in the configuration (`unknownFields`), so an older phone does not remove what a newer server or editor wrote. The exceptions are `at` of a pane and the values that a launcher page rewrites in `appData`.
- RC3. Conflict rule (`decideWrite`): a write names the revision that it started from and the time of the edit.
  1. A write from the current revision is accepted.
  2. A write with the same configuration as the stored one changes nothing.
  3. A write from another revision is a conflict. The later edit wins. An edit time in the future counts as the server time.
  4. The version that loses goes to the history. The phone also keeps its own copy of a layout that it replaces (README R92), so an old history or a lost answer loses nothing.
- RC4. The server keeps the last 50 versions that a normal write replaced (`HISTORY_LIMIT`), and apart from them the last 50 of conflicts, so ordinary saves never push out a version that lost. It stores the kept version before the new one. A version takes the place of an older one with the same layout, so repeated writes push nothing out. A request takes at most 3 MB (`BODY_LIMIT`, in bytes); a larger layout answers 413 and stays on the phone.
- RC5. The phone syncs when the launcher comes to the front, when the live socket reports a revision that the phone does not have (RC22), every 60 seconds while the launcher is in front and the socket is down or the last sync failed, and 3 seconds after a local change. A call that has no answer after 60 seconds fails. A sync that is asked for while another runs runs once more after it. Signed out, or waiting for the choice of RC9, the phone stops the 60-second poll and the socket until a sign-in, that choice, a change of the sync settings, or the launcher in front again. A sync whose server or Remote control switch changed while it ran keeps nothing of its result, and stores no layout of the old server.
- RC6. A configuration from the server is not a local change, so it never goes back up.
- RC7. A local change that happens while a sync call is open stays marked and goes up on the next sync. So does a change before the phone loaded its sync settings at the start (for example the removal of README R86): nothing saves the settings before they load, and the change goes over them. A server version is stored only when the phone layout is still the one that the sync step read (its generation, README R88), so a change on the phone just before that write stays too. The phone also compares its layout with the one that it last synced (`syncedKey`): a difference counts as a local change without the mark, because the app can stop between the write of a page and the mark, and versions up to 4.4 kept no key. Sync settings that do not read, and a stored revision that is no count, give the defaults, so the next link asks like a first one (RC9).
- RC8. The phone sends its app list (label and package name) only when the list changed.
- RC9. First link (a new phone, or a new server address): an empty server gets the phone layout. When another client writes first, that upload follows RC3 like any other: a lost write applies the server layout. If the server has another layout, the phone asks "Use this phone's layout" or "Use the online layout", and syncs nothing until the user picks one. The other layout stays: the online one in the history, the one of the phone under Settings > Backup > Earlier layouts (README R92). "Use the online layout" sends nothing up.
- RC10. The phone holds no secret except its Access session: the cookie in the shared WebView cookie store (see "Sign-in").
- RC11. The configuration includes the stored data of launcher panes (`appData`, by origin and key), so the grids, the dock and the grid settings sync with the layout. A launcher pane writes its keys on the phone (`LauncherRequests.kt`); that write is a local change (RC5, RC7). The phone also takes the tiles of uninstalled apps out of the launcher data (README R86); that write is a local change too.
- RC12. When the phone cannot read its own configuration (for example a version 1 layout after the update to 1.8), the sync takes the server's configuration and sends nothing up. The exact text that it could not read stays on the phone (README R92).
- RC13. The Worker serves the layout editor at `/editor/` from the assets folder of `kitshn.recipe.ts`, with `runWorkerFirst`. Every request goes to the Worker first, so the editor files pass the same Access check as the API. `/editor` sends to `/editor/`.
- RC14. The editor gets the status from the live socket (RC22), and loads the configuration when the revision changes. While the socket is down, each failed open asks `GET /api/status` once. Without local edits, the new version replaces the draft. With local edits, the editor shows the new version and offers "Reload" (drop the edits) and "Keep my edit" (the draft starts from the new version, so the next save replaces it and the server keeps it in the history).
- RC15. The editor saves through `PUT /api/config` with `client: "editor"`, the revision that the draft started from and the time of the last edit (RC3). A save that loses the conflict rule shows the server version with the same two choices. The server's `validateConfig` is the only gate for a write; the editor runs the same check to show a problem before the save.
- RC16. `GET /api/icon-pack/<id>` answers the Florb pack at the address that the stored configuration names for `<id>` in `settings.iconPackSources`. The server fetches no other address, and uses the checks of `downloadPack` (https only, no cookies, the size and time limits, the pack format, the pack id). The editor checks the pack again with `parseIconPack`.
- RC17. The editor draws grid panes with the launcher's code (`metrics`, `FolderTile`, `Icon`) and changes them with the launcher's rules (`applyDrop`, `resizeItem`, `gridSettingsEntries` in `reflow.ts`), so a change in the editor is the same change as on the phone. History > Restore loads a kept version into the draft; Save writes it as a new revision. Search settings use the phone's schema the same way (`parseSearchSettings`, `toStored`, README R76).
- RC18. `PUT /api/diagnostics` takes `{lines: [{seq, t, tag, text}]}`: at most 500 lines (`DIAGNOSTICS_PER_UPLOAD`), a tag of `DIAGNOSTIC_TAGS` (icons, bridge, exit, crash, pane, slow, page, focus), a text of at most 300 characters. A request that breaks a rule stores nothing. The server adds the lines after the stored ones and keeps the newest lines whose JSON is at most 200 KB (`DIAGNOSTICS_KEEP`). `GET /api/diagnostics?since=<ms>` answers the lines at that time or later, oldest first. Both have the Access check of every `/api/` request.
- RC19. With Remote control on and Settings > Remote control > "Send diagnostics to my sync server" on (the default), each sync (RC5) sends the lines after the last line that the server took (`diagnosticsSeq`). A phone whose log started again sends all its lines. A new server address starts from the first line.
- RC20. A diagnostic line holds no private data: no contact data, no notification text, no search query, no address beyond a host, no exception message. Package names, pane ids, request kinds, exception classes, times and counts are allowed. `bin/florb-remote.mjs diagnostics [--since 30m|2h|1d|<ISO time>]` prints the lines.
- RC21. The phone sends its widget report (README R73) with each sync when it changed (a hash of it in `widgetsKey`): every installed Android widget provider (`provider` as `package/class`, `label`, `app`, sizes in dp with 0 for no limit, `targetCellWidth`/`Height` with 0 for none, `resize` of `none`, `horizontal`, `vertical`, `both`, Android's default padding in dp on each axis) and the grid size in dp of each Android widget pane at its home. It holds no widget id and nothing that a widget shows. `PUT /api/widgets` checks it with `parseWidgets` (at most 2000 providers, 200 panes, sizes up to 10000 dp) and keeps only the newest report.
- RC22. Live updates: `/api/live?client=<name>` takes a WebSocket. It has the same Access check as every other path: the Worker verifies the token and gives the identity to the Durable Object. The server sends the status (the answer of `GET /api/status`, with the identity of that socket) to every open socket when a socket opens or closes, after each accepted configuration write, and after each upload of the app list or the widget report. The status holds no layout: a client loads only what changed. All identities share the one store (see "Known limits"), so every socket gets every change.
- RC23. The server uses the WebSocket Hibernation API: the Durable Object sleeps while its sockets are open and quiet. A client sends `ping` every 30 seconds (`LIVE_PING_MS`); the auto-response of the Durable Object answers `pong` and does not wake it. A client without a pong after 10 seconds opens a new socket. After a failure, a client waits 1, 2, 4 seconds and so on, at most 60 seconds, before the next open; a status resets the wait. Any other message from a client closes its socket with code 1003.
- RC24. A client acts only on a revision that it does not have. A status that comes while the phone syncs or the editor saves waits until that call ends, so a client's own write never comes back as a change from elsewhere or as a conflict. The phone keeps its socket open only while Remote control is on, the launcher is in front and the sync is not paused (RC5): the screen off or another app in front closes it. The phone applies a pushed layout with the same sync step as RC5, so RC6 holds, and the native pager keeps the view of each pane that did not change.
- RC25. "Last seen" (`lastSeen` of the status): a call writes the time of its client to storage only when the stored time is 60 seconds old or more (`SEEN_WRITE_MS`); the answer of the call has the exact time. A client with an open socket counts as seen at its last ping, with no write. A close stores the last ping. `live` of the status lists the clients with an open socket.
- RC26. The Worker refuses every request whose `Origin` is not its own address (403), after the Access check: another website cannot open the live socket or write with the person's cookie. A request without `Origin` passes (the CLI, a page that the person opens). No other site can show the editor in a frame.
- RC27. The editor keeps its unsaved draft in the browser (`draftStore.ts`: the layout, the version that it started from, the time of the last edit). It survives the end of the Access login, a reload and a closed tab. The next page loads it as unsaved edits; when the server changed in between, RC14 asks. When the login ends, the draft also stays on the open page, with "Sign in again"; a login in another tab goes on at once. The page asks before it closes only when the browser does not hold its draft (no space, or another tab with newer edits). Undo steps do not survive.

`__tests__/remote.test.ts` and `__tests__/server.test.ts` check RC1 to RC4, RC6 to RC9, RC12, RC13, RC16, RC18, RC19, RC21 to RC23, RC25, RC26 and the Access check. `__tests__/layoutSafety.test.ts` stops the phone after each step of a sync, from each state that a version up to 4.4 can leave, and checks that no layout is lost (RC3, RC4, RC7, RC9). `__tests__/layoutWrites.test.ts` checks the generation check of RC7. `__tests__/remoteRuntime.test.ts` checks the phone's loop of RC5, RC7 and RC9. `__tests__/live.test.ts` checks the client side of RC22 and RC23. `scripts/editor-checks.mjs` checks RC14, RC22, RC24 and RC27 in the editor. `__tests__/config.test.ts` checks the limits of RC11. `__tests__/editor-layout.test.ts` checks the pane moves of the editor (Home always has a pane).

## Sign-in

Cloudflare Access guards the server address.

- **Phone.** Settings > Remote control > Sign in opens `/phone?state=…` of the server in the browser of the phone, so saved logins and passkeys work. After the Access login, the page shows "Return to Florb". The button hands the Access session of the browser to Florb. Florb takes it only with the `state` that it made for this sign-in, once, and stores it as the Access cookie in the WebView cookie store. React Native's `fetch` on Android uses the same store (`ForwardingCookieHandler`) when `credentials` is `include`, so the sync calls carry the cookie. The button names Florb's package, so no other app can get the session. The session lasts as long as the Access session of the browser (30 days from its login by default, kitshn K-109). When it ends, the status shows "Not signed in".
- **Agent or person on a computer.** The CLI gets a token with `cloudflared access token`. The first call runs `cloudflared access login`, which opens the browser for the same Access login.
- **Server.** The Worker verifies `Cf-Access-Jwt-Assertion` with the keys of the Access team, and checks `iss` and `aud` (kitshn `docs/user/app-identity.md`).

Known limit: the button needs a browser that opens `intent:` addresses.

## Agent use

Requires Node 22 or later and `cloudflared` (`brew install cloudflared`).

```sh
R=~/Github/florb-launcher/main/bin/florb-remote.mjs
$R status                       # revision, last writer, when the phone was last seen, the live clients (RC25)
$R apps                         # installed apps: label and packageName
$R widgets                      # Android widget providers with their size rules, and widget pane sizes (RC21)
$R diagnostics --since 2h       # the phone's diagnostic log of the last 2 hours (RC18 to RC20)
$R get --out /tmp/florb.json    # {revision, config, editedAt, savedAt, by}
# Change /tmp/florb.json, for example with jq. Keep "revision": it is the base of the write.
$R put /tmp/florb.json          # exit 3 when an older edit loses a conflict
$R history                      # kept versions, newest first
$R restore <id>                 # write a kept version back
```

### The layout (version 2)

```text
{ version: 2,
  panes:    [{id, at, label, url, appHosts, signInHosts, desktopMode, hiddenElements, launcher, css?, script?}
             or {id, at, label, widget: {html, hosts}}
             or {id, at, label, appWidgets: {columns, rows, screenRows, gap, margin, padding, radius, items}}],
             at: {x, y}, or null for an off-map pane
  settings: {hiddenApps, appLabels, iconPack, iconOverrides, iconPackSources, pageDots?: {shown, holdMs}, launcherBundle?},
  appData:  {"<origin>": {"<key>": <JSON>}} }
```

`settings.launcherBundle` is the https address of a signed bundle of the launcher pages (README R39, [`bundles.md`](bundles.md)). Leave it out for the pages in the APK.

`css` and `script` are the pane's own CSS and script (README R35), at most 50 000 characters each; an empty one is left out. A script that an agent writes runs on the phone in that site with Yarden's rights there: write one only when Yarden asks for it.

A pane with `widget` is a widget pane (README R38): `html` is the whole page (at most 50 000 characters), `hosts` the host names or `*.domain` patterns that it can load from over https (at most 20; empty for no network). It has no other fields. It never gets the launcher bridge or the layout's data. Example: add a clock right of Home.

```sh
$R get --out /tmp/f.json
jq '.config.panes += [{"id": "clock", "at": {"x": 1, "y": 0}, "label": "Clock", "widget": {"html": "<p style=\"color:#fff\">Hello</p>", "hosts": []}}]' /tmp/f.json > /tmp/f2.json
$R put /tmp/f2.json
```

A pane with `appWidgets` is an Android widget pane (README R44, R59): real Android widgets on a cell grid, drawn natively on the phone. It has no other fields. `appWidgets` holds:

| Key | Value |
|---|---|
| `columns`, `rows` | The grid, 1 to 12 columns and 1 to 40 rows |
| `screenRows` | The rows on one screen height, 1 to `rows`. The cell height comes from it; more rows scroll |
| `gap`, `margin` | The space between cells (0 to 32 dp) and around the grid (0 to 48 dp) |
| `padding` | `true` for Android's default widget padding; `false` (the default of a new pane) lets each widget fill its box |
| `radius` | The corner radius of each box and of the widget's own background, 0 to 48 dp; 0 for square corners |
| `background` | Optional (README R73). Missing: no background. `"card"`: the colour of the launcher's menus. `"#RRGGBBAA"`: that colour with its opacity. A phone with Florb 3.7 or earlier cannot read it |
| `items` | At most 20 boxes: `{id, col, row, w, h, widgets, padding?, radius?}`. `id` is 1 to 40 characters and unique in the pane. `col`, `row` (0 is the top left), `w` and `h` are cells; a box stays inside the grid and covers no other box. `widgets` lists 1 to 6 providers (`ComponentName` text): more than one is a stack, the first on top. `padding` and `radius` override the pane's values for this box |

Widget ids belong to one phone, so the layout never holds them: the phone keeps each widget with its box `id`. A box that moves or resizes keeps its widget. A provider without a widget on the phone shows "Tap to add … again" in its box. An agent can add an empty pane, move, resize or remove a box, or change the grid; a removed box takes its widgets off the phone. To add a widget, add a box with the provider name: the phone shows "Tap to add …" in it until Yarden taps it; a long press on an empty cell of the pane also adds one. `$R widgets` lists the providers with their size rules. The phone does not check a size that an agent sets against the widget's own limits; the layout editor does (README R73).

A pane with `at: null` is off the map (README R56): it has no cell, no page dot and no swipe reaches it. It shows only through an action, as a mini pane (`{kind: "miniPane", paneId, width, height}`). Any kind of pane can be off the map; Home (0, 0) cannot. Phones with Florb 2.9 or earlier cannot read a layout with an off-map pane.

A pane is the web page in one cell of the page map. The app grids and the app list are panes of the bundled web app: `url` is `https://appassets.androidplatform.net/launcher/grid.html`, `.../drawer.html` or `.../search.html` (search, README R34), and `launcher` is `true`. Their data is `appData["https://appassets.androidplatform.net"]` (`web/launcher/src/model.ts`). A page keeps the fields and the kinds of tile that it does not know, so an older phone never removes what a newer Florb wrote; a known field with a broken value refuses the data:

| Key | Value |
|---|---|
| `grid` | `{columns, rows, iconSize, showLabels, iconShape, dockEnabled, lockLayout, notificationDots?, colors?, folderDensity?, folderOpenDelay?, allowOverlap?, folderStyle?, dynamicStyle?}`; `folderStyle` and `dynamicStyle` are folder styles (below; `{}` when missing, README R85); `allowOverlap` (false when missing, README R77) lets widgets and portals share cells with other tiles, and the order of `items` is then the order of the layers; `notificationDots` is `off`, `dot` (when missing) or `count`; `colors` is `fixed` (when missing) or `wallpaper`; `folderDensity` is 1 to 2 in steps of 0.25 (1.5 when missing, README R40); `folderOpenDelay` is the milliseconds that a drag rests on a folder before the folder opens, a whole number from 300 to 1500 (600 when missing, README R58) |
| `dock` | `[{id, tile, gestures?, iconScale?}]`, left to right: tiles of one cell (`app`, `shortcut`, `contact` or `link`, see `pane:<pane id>`), each with its own `id`, item gestures and, for an app, `iconScale` (README R41, R50) |
| `pane:<pane id>` | `{items: [{id, col, row, w, h, tile, gestures?, iconScale?}]}`; `iconScale` (apps only, 0.75 to 1.75, README R41) is the icon size relative to the grid icon size; `tile` is `{kind: "app", packageName}`, `{kind: "folder", name, tiles, overflow, cover?, style?}` (`tiles` like the `dock` entries, README R50; `cover` only `true`, "Show as its first app", README R28; `style` a folder style, README R85: `{box?, corner?, border?, hideName?, preview?, panel?, blur?, columns?}` with `box` and `panel` colours `#RRGGBBAA`, `corner` an icon shape, `border` and `hideName` true or false, `preview` 2 or 3, `blur` 0 to 24, `columns` 3 or 4), `{kind: "dynamic", name, rule, overflow, cover?, style?}` (a dynamic folder of any size, README R70: `name` 1 to 40 characters, `rule` as in `docs/rules.md`; the phone computes its apps, the layout holds only the rule), `{kind: "widget", widget: {html, hosts}}` (a widget of any size, README R38; it takes no touches), `{kind: "portal", paneId, showName?}` (a pane of the layout shown at the tile's place, any size, README R68; `paneId` 1 to 100 characters, `showName` only `true`; a phone with Florb 3.2 or earlier cannot read it), `{kind: "glance", lines, units, city?, weatherApp?}` (At a Glance, any size, README R74: `lines` 0 to 3, `units` `celsius` or `fahrenheit`, `city` 1 to 100 characters, `weatherApp` a package name; a phone with Florb 3.7 or earlier cannot read it), or one cell (README R47): `{kind: "shortcut", packageName, shortcutId, label}`, `{kind: "contact", lookupKey, label, detail?}`, `{kind: "link", url, label, icon?}` (`url` https, at most 2000 characters; `label` 1 to 200 characters; `icon` an https image, at most 2000 characters, from the add sheet, README R61; a phone with Florb 2.10 or earlier cannot read a link tile with `icon`). Phones with Florb 2.3 or earlier cannot read these three. A contact tile with `detail` (README R55) does one action on one detail of the contact: `{kind, label, index, action}`, for example `{"kind": "phone", "label": "Mobile", "index": 0, "action": "call"}`. `kind` is `phone` (`call`, `message`), `email` (`email`), `address` (`navigate`, `waze`), `website` (`browse`), `event`, `note` or `app` (`open`); `label` is the detail's type label, or an app row's MIME type; `index` (0 to 99) is its place among the contact's details of the same kind and label. The layout never holds the number or the address: the phone finds the detail in the contact. Phones with Florb 2.6 or earlier cannot read a contact tile with `detail` |
| `gestures` | `{tap, doubleTap, swipeUp, swipeDown, swipeLeft, swipeRight, home}`: one action each. Missing key: a swipe down expands the notifications, a swipe up and Home on Home open search |
| `canvas:<pane id>` | `{snap, items: [{id, x, y, w, h, rotation?, tile}]}` of a canvas pane (README R75): CSS pixels from the pane's top left (`x`, `y` -4000 to 8000; `w`, `h` 24 to 4000), `rotation` -180 to 180 degrees (never on a portal), at most 200 items; the last item is on top. `tile` is any tile of `pane:<pane id>`, or `{kind: "text", text, size, bold, align}` (`text` 1 to 500 characters, `size` 10 to 120, `align` `start`, `center` or `end`). Ids are unique in the canvas, folder tiles too |
| `reflow` | `{columns, rows, panes: {"<pane id>": [items]}, dock}`: the layout before the last change of columns or rows (README R42). Leave it as it is: the launcher uses it only while the grids still match it, so a change of a `pane:<id>` key or the dock makes it unused |
| `drawer` | `{columns}` |
| `known` | package names that are not new any more |
| `tags` | `{"<package name>": ["<tag>", …]}`: the tags of each app (README R71), 1 to 10 per app, 1 to 30 characters each, no tag twice in any case |
| `focus` | `{modes: [{id, name, panes, grids, dock?, iconPack?, colors?, pageDots?, hideApps}]}`: the focus modes (README R81, `web/launcher/src/focus.ts`), at most 12, in the order of the mode chips. `id`: 1 to 40 characters of a to z, 0 to 9 and `-`, once. `name`: 1 to 30 characters. `panes`: `{"<pane id>": {x, y} or null}`, no cell twice. `grids`: `{"<grid pane id>": {hide: [item id…], swap: {"<item id>": tile of one cell}}}`, at most 200 each, no item in both. `dock`: like the `dock` key. `iconPack`: an icon pack id or null. `colors`: `fixed` or `wallpaper`. `pageDots`: like `settings.pageDots`. `hideApps`: at most 300 package names. `when` (README R82): `{match: "all" | "any", conditions}` with 1 to 10 of `{kind: "time", from, to, days}` (minutes 0 to 1439; `days` 0 for Sunday to 6), `{kind: "wifi", ssid}`, `{kind: "bluetooth", name}` (1 to 64 characters), `{kind: "charging"}`, `{kind: "headphones"}`. `automations` (README R83): at most 20 of `{id, name, when, then}`: `id` like a mode id, `name` 1 to 30 characters, `when` as above, `then` a `florb://action/` address of README R60 (not `editor` or `list`), or `florb://action/app?package=`. Missing: none. Missing key: no modes. Which mode is on stays on the phone. A phone with Florb 3.7 or earlier ignores the key |
| `searchSettings` | `{off: [source…], order?, max?, contactDetails?, contactApps?, engine?, recents?, enterOpensFirst?, keyboardAtOnce?, match?, handlers?, swipes?}` (README R54, R64, R66; `web/launcher/src/search/settings.ts` has the rules). A source, group, engine, action or field that this version does not know stays stored; only that entry falls back to its default. `off`: the sources that are off, of `contacts`, `calendar`, `shortcuts`, `settings`, `appActions`, `typed`, `maps`, `math`, `web`, `providers`. `order`: all of `typed`, `math`, `apps`, `settings`, `shortcuts`, `web`. `max`: `{apps, shortcuts, settings: 1 to 20; contacts, providerItems: 1 to 8; events: 1 to 6}`. `contactDetails`: of `phone`, `email`, `address`, `website`, `event`, `note`. `engine`: `{kind: "google" \| "duckduckgo" \| "kagi"}` or `{kind: "custom", template}` (https, with `%s`, at most 500 characters). `recents`: `{keep: 0 to 100, record}`. `match`: `anywhere` or `start`. `handlers`: `{defaults: {kind: package}, blocked: {kind: [package…]}, hidden: [package…]}` with the kinds `call`, `message`, `email`, `navigate`, `link`, `web` (at most 100 packages a list; a default is never blocked). `swipes`: `{type: {right, left}}` with an action or null, by type (`contact`, `app`, `shortcut`, `event`, `number`, `email`, `web`, `provider`). Missing key or field: the default (all sources on, Google, 40 recents) |

Item gestures (`gestures` of a grid item or a dock entry) are `{tap?, longPress?, swipeUp?, swipeDown?}`. A missing trigger keeps the item's own behaviour. An action is one of (`web/launcher/src/actions.ts`):

```text
{kind: "none" | "drawer" | "notifications" | "lock" | "settings" | "gridMenu" | "recents" | "search"}
{kind: "app", packageName}
{kind: "shortcut", packageName, shortcutId, label}
{kind: "folder", itemId}          a folder on the same grid pane
{kind: "pane", paneId}            the pane on the map, wherever it is (README R84)
{kind: "miniPane", paneId, width, height}   the pane in a floating card (README R57); width and height in dp, 120 to 1200
```

A folder cover: `{"tap": {"kind": "app", "packageName": "<first app>"}, "swipeUp": {"kind": "folder", "itemId": "<the folder's id>"}}`.

The same tile can be on a grid any number of times: on the grid, in folders and in the dock (README R43). Give each grid item, folder tile and dock tile its own `id`; on one grid pane, the ids of the items and of their folder tiles are all different.

Limits: the data of one origin is at most 240 000 characters of JSON with at most 200 keys; at most 20 origins. A pane on the phone can write at most 200 000 characters.

Example: move the folder "Chat" from Home to the grid pane `second`. Pick a free cell on the new grid; this example uses 0, 0.

```sh
$R get --out /tmp/f.json
jq '.config.appData["https://appassets.androidplatform.net"] as $d
  | ($d["pane:home"].items[] | select(.tile.name == "Chat")) as $chat
  | .config.appData["https://appassets.androidplatform.net"]["pane:home"].items |= map(select(.tile.name != "Chat"))
  | .config.appData["https://appassets.androidplatform.net"]["pane:second"].items += [$chat | .col = 0 | .row = 0]' /tmp/f.json > /tmp/f2.json
$R put /tmp/f2.json
```

A grid pane without a `pane:<id>` key is empty: add `{"items": []}` first.

The configuration schema is in `src/config.ts`. A write that breaks a rule fails with the first problem, for example `config: Two panes share a map position`. The server does not check the inside of `appData`; the launcher pages check their own data and show a problem. The phone shows the change at once while the launcher is in front (RC22), or when it comes to the front.

HTTP API, for other clients. Each call needs the Access login. Send `x-florb-client: <name>`.

| Call | Body | Answer |
|---|---|---|
| `GET /api/status` | | `identity`, `revision`, `by`, `savedAt`, `appsUploadedAt`, `widgetsUploadedAt`, `lastSeen` per client, `live` (RC25) |
| `GET /api/live?client=<name>` | WebSocket | The status after each change (RC22). Send `ping` every 30 seconds; the answer is `pong` (RC23) |
| `GET /api/config` | | `{current: Stored or null}` |
| `PUT /api/config` | `{baseRevision, editedAt, client, config}` | 200 `{outcome: "accepted" or "unchanged", current, keptId}`, 409 `{outcome: "rejected", current, keptId}`, 400 `{error}` |
| `GET /api/apps` | | `{report: {apps, uploadedAt} or null}` |
| `PUT /api/apps` | `{apps: [{label, packageName}]}` | `{uploadedAt}` |
| `GET /api/widgets` | | `{report: {providers, panes, uploadedAt} or null}` (RC21) |
| `PUT /api/widgets` | `{providers: [{provider, label, app, minWidth, minHeight, minResizeWidth, minResizeHeight, maxResizeWidth, maxResizeHeight, targetCellWidth, targetCellHeight, resize, paddingWidth, paddingHeight}], panes: {<pane id>: {width, height}}}` | `{uploadedAt}` |
| `GET /api/history` | | `{history: [...]}` without the configurations |
| `GET /api/history/<id>` | | `{kept}` with the configuration |
| `GET /api/icon-pack/<id>` | | The Florb pack JSON from the address in `settings.iconPackSources` (RC16); 404 without an address, 502 when the download fails a check |

## Layout editor

Open https://florb-sync.yarden-zamir.com/editor/ in a browser. Access asks for the same sign-in as the phone.

- **Page map.** Click a pane to edit it. Drag a pane to another cell; drop it on a pane to swap the two. Click `+` in an empty cell to add an app grid, the app list or a website. Under the map: the page dots switch and the hold time of the quick map (`settings.pageDots`).
- **Off-map panes.** Under the map, Off the map lists the panes without a cell (README R56). Drag a pane there to take it off the map, or an off-map pane to a cell to put it on the map; a pane in that cell goes off the map. Click `+` there to add a pane off the map.
- **Phone preview.** The grid uses the bars of a common phone with gesture navigation, and draws the collapsed page dots over its bottom like the phone (`pageDotsHeight` in `src/config.ts`), so the dock sits where it sits on the phone.
- **Grid panes.** Drag tiles to move them; the tiles under the drop place make room, and the drop place has the shape of the tile (README R51). Drop a tile of one cell on the centre of another for a folder, or on a folder to add it; shortcuts, contacts and links go into folders and the dock too. Drag apps from the app list to the grid, a folder or the dock. Drag a tile to Remove, or press Delete.
- **Folders.** Click a folder: name, size, overflow, Show as its first app, its style (README R85) and the order of its apps are in the panel. Drag the corner handle to resize it.
- **Android widget panes.** The phone screen shows each box with its name; it uses the phone's cell size and the widgets' size limits from the widget report (RC21). Drag a box to move it, drag a handle of the selected box to resize it (only the axes on which its widgets resize). Click an empty cell for the list of the phone's widgets: a pick adds a box of its default size there. The pane panel sets the grid and the background (None, Card, Colour with opacity).
- **Widgets.** Click `+` in an empty map cell > Widget for a widget pane; the middle of the page previews it. With no tile selected, the Tile tab has Add widget for a widget tile. Both start with an example clock; edit the HTML and the hosts in the panel. The preview runs the widget with the phone's limits.
- **Portals.** A portal tile (README R68) shows as a dashed box with its pane's name; the pane shows only on the phone. Click it to pick another pane, show its name, resize or remove it. In a pane's panel, Put on Home as a portal adds one at the free place nearest to the top left of Home.
- **Dynamic folders.** With no tile selected, the Tile tab has one button per preset (README R70). Click a dynamic folder: the panel has the same fields as a folder, without the order of its apps (the rule sorts them), and the rule form, with the apps that the editor can compute (names, package names, built-in categories, tags, the grids). Rules that read app use or notifications fill only on the phone. Drop an app from the app list on it to pin the app. An app's panel has its Tags (README R71).
- **Grid settings.** The Grid tab. They hold for every app grid. Folder style and Dynamic folder style at the bottom are the defaults of README R85. Notification dots need notification access on the phone; the editor never gets the notifications.
- **Keyboard.** Tab reaches every pane, tile, canvas item and widget box. Enter selects it, an arrow key moves it one step, Delete removes a tile. Enter on an app of the app list adds it at the first free cell.
- **Save.** Save or Ctrl+S (⌘S). Undo and Redo work until you leave the page; unsaved edits stay (RC27). A phone with the launcher in front takes the change at once.
- **Phone.** The top bar shows "Phone live" while the phone has its socket open, else when the phone was last seen. "live" or "reconnecting" is the state of the editor's own socket (RC22).
- **History.** Restore loads a kept version into the editor; Save writes it.

Icons come from the active Florb pack (RC16). An Android icon pack app, a pack without an address, or a pack that does not load gives letter tiles.

## Test on your computer

```sh
npm run sync-dev            # prints FLORB_REMOTE_TOKEN; port 8787, or: node scripts/sync-dev-server.mjs 18787; /api/live works too
npm run editor-dev          # builds web/editor first; open http://localhost:8787/editor/ and sign in on the dev login page
FLORB_REMOTE_URL=http://localhost:8787 FLORB_REMOTE_TOKEN=<token> bin/florb-remote.mjs status
```

For a phone or an emulator, run `adb reverse tcp:<port> tcp:<port>` and set Settings > Remote control > Server to `http://localhost:<port>`. A release build blocks plain HTTP. For a test build, set `android:usesCleartextTraffic="true"` in the manifest and do not commit it. Sign in on the dev login page.

## Deploy

`kitshn.recipe.ts` deploys the server as a kitshn v3 Worker app (`cfApp`, with the Durable Object `FlorbStore`) from `main` to `florb-sync.yarden-zamir.com`, through `.github/workflows/kitshn.yml`. Other branches do not deploy. The deploy builds the editor first (`build` in `kitshn.recipe.ts`: `npm ci`, then `npm run build:editor`) and uploads `web/editor/dist` as the assets folder. The editor bundles code from `web/launcher/src` and `src/`, so a change there deploys too. Steps that need the owner:

1. Approve the first deploy on the kitshn `/ask` page. The approval gives the repo `control` on the card, so later deploys need no approval.
2. Give Yarden's account a Wire on the card (`use` or more) that needs no passkey, so the phone's WebView login works (see "Sign-in").

The server needs a Worker and a Durable Object with its own protocol (RC1 to RC27), so it stays a `cfApp`. A kitshn Active Site (`site()` with `state` or `collections`) has no place for the conflict rule, the history or the icon pack fetch.

Known limits:

- A kept version from before Florb 4.0 can have an older layout format. The converters for them left the repository: see `bin/convert-*.mjs` at the version 4.4 commit `dd99262`.
- One store for one launcher. A second phone shares it, and every live socket gets every change (RC22). Revisit for more than one device.
