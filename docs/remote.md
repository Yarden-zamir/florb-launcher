# Remote control

Change the launcher from a computer, by hand or through an agent. The phone and the sync server keep one launcher configuration in step. The phone also sends its list of installed apps.

## Parts

| Part | File | Job |
|---|---|---|
| Sync server | `server/worker.ts`, `server/api.ts` | A kitshn Worker app with one Durable Object. It stores the configuration, its history and the app list. |
| Access check | `server/access.ts` | Verifies the Cloudflare Access token on each request. |
| Rules | `src/remote/protocol.ts` | The message types, the validation and the conflict rule. The server and the tests use this one copy. |
| Phone sync | `src/remote/sync.ts`, `src/remote/runtime.ts` | One sync step, and the loop that runs it. |
| Phone settings | `src/settings/RemoteSection.tsx` | Settings > Remote control. |
| Phone sign-in | `SignInActivity.kt` | The Access login in a WebView. |
| Agent CLI | `bin/florb-remote.mjs` | Read and write the configuration from a computer. |
| Dev server | `scripts/sync-dev-server.mjs` | The sync server on your computer, with a stand-in for Access. |

## Requirements

- RC1. The server stores the configuration with a revision number. Each accepted write adds 1.
- RC2. Every configuration passes `validateConfig` (`src/config.ts`) on the server before it is stored, and again on the phone before it is applied. The native side parses it a third time before it stores it. A bad configuration never replaces a good one.
- RC3. Conflict rule (`decideWrite`): a write names the revision that it started from and the time of the edit.
  1. A write from the current revision is accepted.
  2. A write with the same configuration as the stored one changes nothing.
  3. A write from another revision is a conflict. The later edit wins. An edit time in the future counts as the server time.
  4. The version that loses goes to the history. Nothing is lost.
- RC4. The server keeps the last 50 replaced or lost versions (`HISTORY_LIMIT`).
- RC5. The phone syncs when the launcher comes to the front, every 60 seconds while it is in front, and 3 seconds after a local change.
- RC6. A configuration from the server is not a local change, so it never goes back up.
- RC7. A local change that happens while a sync call is open stays marked and goes up on the next sync.
- RC8. The phone sends its app list (label and package name) only when the list changed.
- RC9. First link (a new phone, or a new server address): an empty server gets the phone layout. If the server has another layout, the phone asks "Use this phone's layout" or "Use the online layout", and syncs nothing until the user picks one. The replaced layout goes to the history.
- RC10. The phone holds no secret. It uses the Access cookie in the shared WebView cookie store (see "Sign-in").
- RC11. The configuration includes the stored data of launcher panes (`appData`, by origin and key), so the grids, the dock and the grid settings sync with the layout. A launcher pane writes its keys on the phone (`LauncherBridge.kt`); that write is a local change (RC5, RC7).
- RC12. When the phone cannot read its own configuration (for example a version 1 layout after the update to 1.8), the sync takes the server's configuration and sends nothing up.

`__tests__/remote.test.ts` and `__tests__/server.test.ts` check RC1 to RC4, RC6 to RC9, RC12 and the Access check. `__tests__/config.test.ts` checks the limits of RC11.

## Sign-in

Cloudflare Access guards the server address.

- **Phone.** Settings > Remote control > Sign in opens `/signed-in` of the server in a WebView. Access shows its login first: the email code or GitHub. The Access cookie of the server lands in the WebView cookie store. React Native's `fetch` on Android uses the same store (`ForwardingCookieHandler`) when `credentials` is `include`, so the sync calls carry the cookie. The session lasts as long as the Access session of the card (30 days by default, kitshn K-109). When it ends, the status shows "Not signed in".
- **Agent or person on a computer.** The CLI gets a token with `cloudflared access token`. The first call runs `cloudflared access login`, which opens the browser for the same Access login.
- **Server.** The Worker verifies `Cf-Access-Jwt-Assertion` with the keys of the Access team, and checks `iss` and `aud` (kitshn `docs/user/app-identity.md`).

Known limit: an Access passkey check cannot finish inside a WebView (see the README). The card must sit in a circle that lets Yarden in without a passkey.

## Agent use

Requires Node 22 or later and `cloudflared` (`brew install cloudflared`).

```sh
R=~/Github/florb-launcher/main/bin/florb-remote.mjs
$R status                       # revision, last writer, when the phone was last seen
$R apps                         # installed apps: label and packageName
$R get --out /tmp/florb.json    # {revision, config, editedAt, savedAt, by}
# Change /tmp/florb.json, for example with jq. Keep "revision": it is the base of the write.
$R put /tmp/florb.json          # exit 3 when an older edit loses a conflict
$R history                      # kept versions, newest first
$R restore <id>                 # write a kept version back
$R convert-v1 --dry-run         # print the version 2 form of a version 1 layout (until 1.7)
$R convert-v1                   # write it; the version 1 layout stays in the history
```

### The layout (version 2)

```text
{ version: 2,
  panes:    [{id, at: {x, y}, label, url, appHosts, signInHosts, desktopMode, hiddenElements, launcher}],
  settings: {hiddenApps, appLabels, swipeDownNotifications, iconPack, iconOverrides, iconPackSources},
  appData:  {"<origin>": {"<key>": <JSON>}} }
```

A pane is the web page in one cell of the page map. The app grids and the app list are panes of the bundled web app: `url` is `https://appassets.androidplatform.net/launcher/grid.html` or `.../drawer.html`, and `launcher` is `true`. Their data is `appData["https://appassets.androidplatform.net"]` (`web/launcher/src/model.ts`):

| Key | Value |
|---|---|
| `grid` | `{columns, rows, iconSize, showLabels, iconShape, dockEnabled, pageIndicator, lockLayout, doubleTapToLock}` |
| `dock` | package names, left to right |
| `pane:<pane id>` | `{items: [{id, col, row, w, h, tile}]}`; `tile` is `{kind: "app", packageName}` or `{kind: "folder", name, apps, overflow}` |
| `drawer` | `{columns}` |
| `known` | package names that are not new any more |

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

The configuration schema is in `src/config.ts`. A write that breaks a rule fails with the first problem, for example `config: Two panes share a map position`. The server does not check the inside of `appData`; the launcher pages check their own data and show a problem. The phone shows the change within 60 seconds while the launcher is in front, or at once when it comes to the front.

HTTP API, for other clients. Each call needs the Access login. Send `x-florb-client: <name>`.

| Call | Body | Answer |
|---|---|---|
| `GET /api/status` | | `revision`, `by`, `savedAt`, `appsUploadedAt`, `lastSeen` per client |
| `GET /api/config` | | `{current: Stored or null}` |
| `PUT /api/config` | `{baseRevision, editedAt, client, config}` | 200 `{outcome: "accepted" or "unchanged", current, keptId}`, 409 `{outcome: "rejected", current, keptId}`, 400 `{error}` |
| `GET /api/apps` | | `{report: {apps, uploadedAt} or null}` |
| `PUT /api/apps` | `{apps: [{label, packageName}]}` | `{uploadedAt}` |
| `GET /api/history` | | `{history: [...]}` without the configurations |
| `GET /api/history/<id>` | | `{kept}` with the configuration |

## Test on your computer

```sh
npm run sync-dev            # prints FLORB_REMOTE_TOKEN; port 8787, or: node scripts/sync-dev-server.mjs 18787
FLORB_REMOTE_URL=http://localhost:8787 FLORB_REMOTE_TOKEN=<token> bin/florb-remote.mjs status
```

For a phone or an emulator, run `adb reverse tcp:<port> tcp:<port>` and set Settings > Remote control > Server to `http://localhost:<port>`. A release build blocks plain HTTP. For a test build, set `android:usesCleartextTraffic="true"` in the manifest and do not commit it. Sign in on the dev login page.

## Deploy

`kitshn.config.ts` deploys the server from `main` to `florb-sync.yarden-zamir.com`, through `.github/workflows/kitshn.yml`. Other branches do not deploy. Steps that need the owner:

1. Allow the repo on the kitshn map (K-819).
2. Put the card in a circle that holds Yarden's login without a passkey (see "Sign-in").

Known limits:

- One store for one launcher. A second phone shares it. Revisit for more than one device.
- The server cannot push. The phone asks every 60 seconds while the launcher is in front. Revisit if a change must show faster (WebSocket on the Durable Object).
