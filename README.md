# Florb Launcher

An Android home screen with app grids, resizable folders, an app list, widgets and full websites, on a map of pages that you design. Each cell of the map holds a pane: a web page, or a column of real Android widgets. The app grids and the app list are a local web app in the APK (`web/launcher`, Preact and TypeScript). Any website that you trust can act as a launcher in the same way. A native layer pages between the panes and gives launcher panes the installed apps. React Native 0.88 runs the settings screen and the sync.

It is a normal Home app: no kiosk mode, no lock task, no device admin.

## Features

| Requirement | Where |
|---|---|
| R1. Normal Home app, no lockdown | `android/app/src/main/AndroidManifest.xml` (HOME intent filter only) |
| R2. A map of pages: each pane sits at x, y; Home is 0, 0 | `config.ts` (`PaneSpec.at`), `LauncherPager.kt` |
| R3. Every pane is a web page: the bundled app grid, the bundled app list, a widget (R38) or a website. The one exception is the Android widget pane (R44), a native view | `config.ts` (`PaneSpec`, `launcherPane`), `Pane.kt` |
| R4. Swipe along a row or a column; panes follow the finger and never stop halfway | `LauncherPager.kt`, `PagerGestures.kt` |
| R5. App grid with icons and folders; folders span any size up to the grid (1 × 2, 2 × 1, 3 × 3, …) and scroll their tiles when they overflow; the slots of a folder follow R40 | `web/launcher/src/grid/`, `web/launcher/src/grid.ts` |
| R6. Long-press and drag: move tiles, drop a tile of one cell on another for a folder, drop on a folder to add, drag tiles out of folders, the dock, remove (R50) | `web/launcher/src/grid/GridApp.tsx`, `web/launcher/src/drop.ts` |
| R7. Resize folders with a corner handle | `web/launcher/src/grid/GridApp.tsx` (Resize in the folder menu) |
| R8. App list with search, hide and rename | `web/launcher/src/drawer/DrawerApp.tsx`, settings |
| R9. Any website as a pane, with sessions that stay, sign-in pages inside, other links outside | `PaneView.kt`, `Pane.kt` |
| R10. Settings screen for the panes, icons, apps, remote control, launcher pages (R39) and backup, live; grid settings in the grid (R25) | `settings/SettingsScreen.tsx` |
| R11. Swipe down: the pane above, else the swipe gesture of a launcher pane (R27; by default the notifications) or refresh (websites) | `LauncherPager.kt`, `MainActivity.kt` |
| R12. Back closes the open folder, menu or search of a launcher pane, goes back in a website, else goes to Home. Home always leads to Home | `MainActivity.kt` |
| R13. Starting layout copied from the previous launcher, with Groceries, the work digest and Riffle as website panes | `seed.ts` |
| R14. Backup and restore of the whole layout as text | settings, `config.ts` (`parseConfig`) |
| R15. Remote control: a sync server keeps the layout in step with the phone, and agents read and change it; the phone also sends its app list | [`docs/remote.md`](docs/remote.md) |
| R16. Icon packs: Florb packs (JSON) and installed Android icon pack apps; a bad icon falls back to the app's own icon | `iconPack.ts`, `icons.ts`, `IconPacks.kt`, `settings/IconSettings.tsx` |
| R19. A Florb pack can have an https address in the layout (`settings.iconPackSources`). The phone downloads it when it is missing or has another version, so the sync server can install a pack | `iconPack.ts` (`downloadPack`), `icons.ts` |
| R17. Change the icon of one app: an icon from the active pack, or the original | `ui/IconPicker.tsx` |
| R18. Share the list of installed apps (name and package name) as the input for a custom icon pack | settings > Apps, `iconPack.ts` (`appList`) |
| R20. A pane with `launcher: true` gets the launcher bridge: the installed apps with names and final icons, launching apps and shortcuts, and its own stored data. Only the pane's origin in the main frame gets it (`addWebMessageListener` with that origin, no `addJavascriptInterface`). The launcher checks every message, never runs code from a page and never opens an address that a page names. Settings > pane > "This pane can act as a launcher" | `web/launcher/src/protocol.ts`, `LauncherBridge.kt` |
| R21. A launcher pane keeps its data in the layout (`appData`, by origin and key), so it syncs and agents change it (`docs/remote.md`). Outside Florb, the bundled pages keep it in localStorage | `config.ts` (`AppData`), `web/launcher/src/bridge.ts`, `web/launcher/src/model.ts` |
| R22. A launcher pane gets the bar sizes and the apps before its first paint (a document-start script), so nothing moves after the first frame. It is transparent from the start: no white flash, no tap highlight, no text selection, no callout menu, no zoom, no overscroll glow, no spinner | `PaneView.kt`, `web/launcher/src/styles.css` |
| R23. Drags in the grid: the dragged tile follows the finger with transforms only; tiles under the drop place move to the nearest free cells after a short rest; the drop place shows; an app on the centre of an app makes a folder; drop zones Remove, App info and Uninstall; Undo after Remove; haptic on pick-up and drop; the menu of a long press goes away when the drag starts | `web/launcher/src/grid/GridApp.tsx`, `web/launcher/src/press.ts`, `web/launcher/src/grid.ts` (`makeRoom`) |
| R24. Folders: a tap that is not on a tile closes the open folder; a drag inside the open folder reorders its tiles; a drag out of it closes it, and the tile drops anywhere on the grid; a folder with one tile left becomes that tile | `web/launcher/src/grid/FolderOverlay.tsx`, `web/launcher/src/drop.ts` |
| R25. Grid settings (columns, rows, icon size, folder density, icon shape, names, dock, lock layout, gestures) live in the grid: long-press an empty area > Grid settings. App list: new apps have a dot until they open; the best search match comes first | `web/launcher/src/grid/GridSettingsSheet.tsx`, `web/launcher/src/drawer/DrawerApp.tsx`, `web/launcher/src/search.ts` |
| R26. Launcher panes load only the bundled pages (`/launcher/`, from the APK or a signed bundle, R39) and the icon files (`/icons/app/`, `/icons/pack/`) from the app, through `WebViewAssetLoader`; no other file of the app | `LauncherAssets.kt` |
| R27. Actions (`web/launcher/src/actions.ts`): triggers bound to actions, one action type and one runner for every trigger. Item triggers: tap, long press, swipe up and swipe down on an app, a folder or a dock app (long press > Gestures). Global triggers: tap and double-tap on an empty grid area, a swipe where the map has no pane in that direction, and Home while Home is on screen (long press on an empty area > Gestures). Actions: open an app, an app shortcut or a folder, go to a pane, open the app list, expand the notifications, lock the screen, launcher settings, the grid menu, show the recent apps (full screen, R31), search (R34), nothing. A trigger without an action keeps the item's own behaviour | `web/launcher/src/actions.ts`, `web/launcher/src/runner.ts`, `web/launcher/src/ui/GesturesSheet.tsx` |
| R28. Folder cover: a 1 × 1 folder whose tap opens an app shows that app's icon with a folder mark. Folder menu > "Show as its first app" sets a tap that opens the first app and a swipe up that opens the folder | `web/launcher/src/actions.ts` (`coverGestures`), `web/launcher/src/grid/FolderTile.tsx` |
| R29. Layout editor: a web page on the sync server (`/editor/`) to arrange the panes, the grids, the folders, the dock and the grid settings with the mouse, with the phone's grid rules and the active Florb pack's icons | `web/editor/`, [`docs/remote.md`](docs/remote.md) (RC13 to RC17) |
| R30. Page dots on every pane, websites too: the launcher draws them over the panes, just above the navigation bar; the panes end at the navigation bar and no band is reserved. Collapsed, the dots have one height for every map (28 dp, `PAGE_DOTS_HEIGHT`): the row of the current pane, the rows above and below it half visible and faded, the rest cut off. Launcher panes get that height as `insets.dots` and keep it clear (the grid ends the dock or the last row above it); an Android widget pane ends its widgets above it; a website gets nothing, so the dots float over its page. No scrim darkens the navigation bar. A tap goes to the nearest dot's pane among the rows that show. A hold of `settings.pageDots.holdMs` (400 ms by default, Settings > Page dots) grows them into a map; slide to a pane and lift to go there, with a tick on each cell. Launcher panes are round, websites square | `PageDotsView.kt`, `PaneView.kt`, `config.ts` (`PageDots`) |
| R31. Recent apps tile: a tile of any size on a grid (grid menu > Add recent apps) that looks and acts like a folder: the folder box of R48, the folder slots of R40 with the last spot for the rest, and a name under it ("Recent" by default; tap the name in the open view to rename it, R52). It shows the apps that the person used last, newest first. A tap on an app opens it; a tap on the box opens the full list full screen like an open folder; a drag on an app carries a copy of it to the grid, a folder or the dock; a drag on the box moves the tile; Resize works like a folder. The action "Show recent apps" opens the same full-screen view. Android's usage stats give the list (`UsageStatsManager`, the last 3 days, at most 20 apps), only after the person allows Usage access for Florb. Without it, the box says Allow and a tap opens that setting. Only launcher panes get the list (`LauncherState.recents`); it never goes to websites or to the sync server | `web/launcher/src/grid/FolderTile.tsx`, `web/launcher/src/grid/recents.ts`, `RecentApps.kt` |
| R32. Notification dots: with Notification access (Grid settings > Notification dots > Allow), apps show a dot or a count (`grid.notificationDots`: off, dot, count) on the grid, the dock, folders, the recent apps and the app list. A 1 × 1 folder and a folder cover show the sum of their apps; the overflow spot of a folder shows the sum of the apps that it hides. The rules follow Launcher3: no badge when the channel cannot show one, no group summaries, no notification without words, the count is `Notification.number`. A long press on an app shows its newest notifications (at most 3): a tap opens one, ✕ dismisses it. The long-press menu shows only when its notifications and shortcuts are known (at most 250 ms after the press), and from then on it never moves or changes its size: a dismissed notification keeps its row until the menu closes. Launcher panes get only the counts in their state and one app's notifications on request; websites and the sync server never get them | `FlorbNotifications.kt`, `web/launcher/src/badges.ts`, `web/launcher/src/ui/Menu.tsx` |
| R33. Colours from the wallpaper: Grid settings > Colours, `fixed` (Florb's own colours, the default) or `wallpaper`. With `wallpaper`, folders, panels, menus, sheets, the app list and accents take the wallpaper's palette: Material You's system colours on Android 12 and later, else the wallpaper's main colours (Android 8.1 and later). Labels follow light or dark wallpaper in both cases. The pages set the colours before their first paint, and change them when the wallpaper changes | `WallpaperTheme.kt`, `web/launcher/src/theme.ts` |
| R34. Search: a pane of the map (Settings > Panes > Search, `/launcher/search.html`), and the same panel over a grid or the app list (the action Search; by default a swipe up where no pane is below, and Home while Home is on screen). Sources: apps, the shortcuts of all apps, sums (`12*(3+4)`, `15% * 80`), units (`5 km to mi`, `20 c to f`), contacts (only after the person taps Allow contacts and Android's dialog allows them), web search (the browser, with an address that Florb makes), and the search providers of launcher panes. Enter opens the first row; a sum or a unit row copies its value. The rows that the page knows at once show in the same frame as the key press; contacts and providers answer later and go after all other rows, so no row moves. The keyboard opens with the panel. Contacts, the shortcuts of all apps and the providers' answers go only to the bundled pages, never to websites or to the sync server, except a contact that the person adds to Home (R47). A provider gets every query as the person types | `web/launcher/src/ui/SearchPanel.tsx`, `web/launcher/src/searchSources.ts`, `MainActivity.kt` (search) |
| R35. Own CSS and script per pane (`PaneSpec.css`, `PaneSpec.script`, at most 50 000 characters each): in Settings > Panes > a pane > Edit pane… (CSS and script… for a bundled pane), and in the layout editor. Florb adds them at document start, in that pane only, in every page and frame of the start page's origin; pages of other hosts in the pane get nothing. The CSS is a constructed style sheet, so the site's Content Security Policy does not block it. The script runs before the site's own scripts and with the site's rights; a website pane's script gets no launcher bridge. A change applies when the pane loads again (Florb loads it at once). Both editors warn that the script acts as you on that site | `config.ts` (`withCode`), `Pane.kt` (`codeScripts`), `PaneView.kt` (`applyCode`) |
| R36. Live icons: an icon can show the date or the time (`AppEntry.live`). A Florb pack's `live` templates (SVG text, filled with the date and time; no code runs). An Android icon pack's Nova `<calendar component prefix>` (the drawables `<prefix>1` to `<prefix>31`) and `<dynamic-clock>` (a layer list with `RotateDrawable` hands that turn around their centre; the face and the hands render once, the page turns the hands like Launcher3). The launcher pages draw them and update them at midnight, or every minute when they show the time, only while the pane is on screen, with no blank frame. A Florb pack's `fallback.monochrome` colour draws an app's monochrome icon layer (Android 13 and later) in that colour instead of its full icon. Neo minimal has a live Calendar and Clock, and uses the monochrome layer for other apps | `web/launcher/src/liveIcons.ts`, `web/launcher/src/ui/Icon.tsx`, `IconPacks.kt` (`live`, `monochromeLayer`) |
| R37. A website pane with no pixel on screen pauses: `WebView.onPause` and an invisible WebView, so Chromium draws nothing, runs no animation frames and slows its timers. It runs again at the first pixel of a drag or a slide, so it shows its page as it comes in. Launcher panes stay live | `LauncherPager.kt` (`onPagesOnScreen`), `PagerGestures.kt` (`onScreen`), `PaneView.kt` (`setOnScreen`) |
| R38. Widgets: a small web page whose HTML lives in the layout (`Widget`: `html` of at most 50 000 characters, `hosts` of at most 20), so no site hosts it. A widget is a whole pane (`PaneSpec.widget`) or a tile of any size on an app grid (`{kind: "widget"}`). It never gets the launcher bridge, the stored data or other private data. It loads only inline code, and over the network only https addresses on its `hosts` (none when empty): a Content Security Policy enforces this, and for a widget pane also the native request filter. A widget pane runs on its own origin (`https://w<hash of the pane id>.widget.florb.invalid`), keeps its own storage, draws on the wallpaper between the bars, takes touches, pauses off screen like a website (R37), and opens a link outside only after a tap. A widget tile is a sandboxed `data:` frame with an opaque origin and no storage; it takes no touches, so the tile's tap, long press, drag, resize and gestures work as for other tiles. Add a widget pane in Settings > Panes or in the layout editor; add a widget tile in the layout editor (Tile tab > Add widget). Both start with an example clock. Agents write both through the sync server ([`docs/remote.md`](docs/remote.md)) | `web/launcher/src/widget.ts`, `Widget.kt`, `PaneView.kt`, `web/launcher/src/ui/WidgetFrame.tsx` |
| R39. Signed bundles: the launcher pages (grid, app list, search) update without a new APK. The layout names a bundle address (`settings.launcherBundle`, https). The phone downloads it when the launcher starts and when the address changes, and the native side checks it: an Ed25519 signature by Florb's bundle key (the public key is in the APK), the format, safe file paths, the three pages, and `minAppVersionCode` against the app's version code, and a `sequence` that is not lower than the highest that the phone took (a rollback guard). A bundle that passes serves `/launcher/` in place of the APK's copy, never a mix of both; it takes over when the launcher leaves the screen, so no page changes in front of the person. A bundle that fails any check never loads: the launcher keeps what it loads now, and Settings > Launcher pages says why. No address: the APK's pages. `bin/florb-bundle.mjs` builds and checks bundles ([`docs/bundles.md`](docs/bundles.md)) | `LauncherBundles.kt`, `Ed25519.kt`, `LauncherAssets.kt`, `src/launcherBundle.ts`, `bin/bundle-lib.mjs` |
| R40. Folder density (Grid settings > Folder density, and the layout editor; 1 to 2 in steps of 0.25, default 1.5): on each axis, a folder that spans n cells has floor(n × density) app slots, at least n. At 1.5: 1 → 1, 2 → 3, 3 → 4, 4 → 6. Only the span and the density count, never the column or row count or the screen; the icons shrink to fit the slots. The overflow choices (preview, sideways, up and down) and the open folder work with these slots | `web/launcher/src/grid.ts` (`folderSlots`, `folderLayout`), `web/launcher/src/grid/FolderTile.tsx` |
| R41. Icon size of one app: long-press an app or a dock app > Icon size… (0.75 to 1.75 times the grid icon size, a slider that shows each value on the app at once and stores it when the finger lifts), and in the layout editor. Each copy of an app on a grid and in the dock has its own size (`GridItem.iconScale`, `DockEntry.iconScale`). The app keeps its cell. A larger icon takes the space of its name first, and never grows past its cell, so it never covers a neighbour | `web/launcher/src/grid/IconScaleBar.tsx`, `web/launcher/src/grid/metrics.ts` (`scaledIcon`) |
| R42. A new column or row count moves the tiles of every grid and the dock by fixed rules: tiles that fit keep their place from the top left; a tile that does not fit goes to the nearest free place; a folder, the recent apps or a widget shrinks only when it fits nowhere at its size; apps that fit nowhere, and dock apps past the column count, go into a folder "Overflow" in the bottom-right cell (Home's for the dock). The old count gives the old layout back exactly, while no other change came between (`reflow` key). The grid behind the short Grid settings sheet shows each step at once | `web/launcher/src/reflow.ts` |
| R43. The same tile can be on Home any number of times: on the grid, in folders and in the dock at once, also twice in one folder or in the dock. Add to Home always adds a new copy. Every grid item, folder tile and dock tile has its own id, so a move, a remove, Undo, gestures and the icon size act on one copy | `web/launcher/src/data.ts` (`addToHome`), `web/launcher/src/drop.ts` |
| R44. Android widget pane: real Android app widgets (`AppWidgetHost`) in a native pane, no WebView (`PaneSpec.appWidgets`; Settings > Panes > Android widgets, or the layout editor). A full-width column, top to bottom, with no scroll view: a widget takes its provider's default height (`targetCellHeight`, at least `minHeight`), and Florb refuses a widget that does not fit and says so. A long press on an empty part adds a widget: Android's picker when the phone has one, else Florb's list (name, app, preview); then Android's bind dialog when Florb may not bind at once, and the widget's setup screen when it needs one. A long press on a widget opens Taller, Shorter (one cell of 70 dp, within the widget's resize limits and the free space), Reconfigure and Remove; the widget's own buttons do not fire. A widget gets its size from the bind on (`updateAppWidgetSize` on a change). Lists and grids in a widget keep their swipes while they can scroll that way; a stack of cards keeps up and down swipes. Widget ids belong to the phone: the phone keeps them (`florb-app-widgets`), the layout keeps only the provider names, top to bottom. A provider without a widget on this phone (a new phone, a reinstall, the app was removed) shows "Tap to add … again" in its place, with the widget's height. An app's "Add to Home screen" for a widget (`requestPinAppWidget`, only while Florb is the Home app) goes to the end of the first Android widget pane when it fits. Back on the pane goes to Home | `MapPane.kt`, `AppWidgets.kt`, `AppWidgetPaneView.kt`, `AppWidgetSlots.kt`, `PinWidgetActivity.kt`, `config.ts` (`AndroidWidgetPaneSpec`) |
| R45. Recent results: with an empty query, search shows the results that the person opened last (apps, shortcuts, contacts, provider results, web searches; no sums or units), newest first, at most 40, in rows of the same shape as typed results, so the first letter moves no row. Opening a result puts it first; a result is in the list once. Long-press a recent result > Remove from recent, or Clear all recent. The list stays on the phone, in the bundled pages' own storage: it never syncs and no website pane or widget reads it. An entry whose app is gone does not show | `web/launcher/src/searchRecents.ts`, `web/launcher/src/ui/SearchPanel.tsx` |
| R46. Every search row has an icon box of the same size from the first paint; an image that loads later shows over a letter or the app icon. Apps: the final app icon (icon packs too). Shortcuts: the shortcut's own icon with a small badge of its app, else the app icon. Contacts: the contact's photo, else a round letter. Sums, units and web search: fixed signs. Provider results: the item's https `icon`, else the provider's https `icon`, else a letter. The phone serves shortcut icons and contact photos at `/private/…` of the launcher origin, reads them when asked and keeps nothing; only the bundled pages get them, every other pane gets 404, and no page gets a content address. The bundled pages load https images only for provider icons, with no referrer | `web/launcher/src/ui/TileIcon.tsx`, `LauncherAssets.kt` (`PrivateImages`), `PaneView.kt` |
| R47. Long-press a search result > Add to Home: a new tile at the first free cell of Home, also when the same tile is there. An app gives an app tile, a shortcut `{kind: "shortcut", packageName, shortcutId, label}`, a contact `{kind: "contact", lookupKey, label}` (the phone reads the photo when it shows it), a web search or a provider item with an https `url` a link `{kind: "link", url, label}`. Sums and units have no menu. Apps also have Change icon, App info and Uninstall. These tiles are one cell; a tap starts the shortcut, opens the contact, or opens the link outside the launcher (the phone reads the address from the layout, `openLinkTile`). They move, take gestures, go with Remove and Undo like apps, and go into folders and the dock (R50). A change of columns or rows keeps them like other tiles; one that fits nowhere stays out until the grid grows (R42). The layout editor shows their name and an app icon or a letter, never a photo. A contact tile puts the contact's name and lookup key in the layout, so they sync like the rest of the layout | `web/launcher/src/searchSources.ts` (`tileOf`), `web/launcher/src/model.ts`, `web/launcher/src/grid/GridApp.tsx` |
| R48. A folder's box covers the app icons of the cells that it spans, not the cells, like the stock launcher: a 1 × 1 folder is one app icon with the icon's corners; a 2 × 1 folder runs from the left edge of its first cell's icon to the right edge of its second cell's icon and is one icon high; a 1 × 3 folder is one icon wide and runs from the top of its first icon to the bottom of its third. Its name sits where an app's name sits in its last row, so the names of one row line up. The apps inside fill the box by the folder density (R40). The resize frame and the layout editor follow the same box. The recent apps take the same box (R31). A widget tile keeps the whole cells: it needs the room | `web/launcher/src/grid/metrics.ts` (`folderBox`), `web/launcher/src/grid/FolderTile.tsx` |
| R49. No empty frame on the return to the launcher. In the background, Android's renderer frees the window's GPU memory: at once on `TRIM_MEMORY_BACKGROUND` or more, and some seconds after the window hides. Each WebView then loses its frame and showed the wallpaper without the page on the return. Florb copies its window when it leaves the screen and covers the window with the copy from the first frame of the return until the pane's WebView reports a new frame (`postVisualStateCallback`), a touch, a page change or 1.5 s. Meanwhile the live panes draw at alpha 0, so nothing shows twice | `ReturnCover.kt`, `MainActivity.kt`, `PaneView.kt` (`whenDrawn`) |
| R50. Every tile of one cell goes anywhere: apps, shortcuts, contacts and links (R47) go on the grid, into folders and into the dock. A folder and the dock hold tiles with ids (`FolderTile.tiles`, the `dock` key: `{id, tile, gestures?, iconScale?}`), so a tile keeps its id, its gestures and its icon size when it moves between the grid, a folder and the dock. In a folder, its gestures and icon size wait until it leaves. A tap opens the tile in all three places; a long press shows its menu; drag, drop, reorder, folder dissolve, Undo, notification dots, the icon size of a dock app, the change of columns or rows (R42) and the layout editor work for every kind. A layout of 2.5 needs `bin/florb-remote.mjs convert-2.6` once | `web/launcher/src/model.ts`, `web/launcher/src/drop.ts`, `web/launcher/src/grid.ts`, `LauncherBridge.kt` (`linkTileAddress`) |
| R51. A drop place looks like what lands there: the icon box and the icon corner of a tile of one cell (a contact round), with its own icon size; the folder box of a folder or the recent apps (R48); the cells of a widget. The same holds for the folder that a drop makes or joins (the folder box behind the target, whose icon shrinks into it), for the dock place, and for the place of a reorder in the open folder. The drag ghost and the resize frame take the same box and corner (`tileShape`), and a blocked drop shows the same box dashed. The layout editor draws them with the same code | `web/launcher/src/grid/metrics.ts` (`tileShape`), `web/launcher/src/grid/GridApp.tsx`, `web/editor/src/GridEditor.tsx` |
| R52. Rename in the open view of a folder or of a recent apps tile: a tap on the name turns it into a text field at the same place and size, with the name selected, and opens the keyboard. Enter or a tap outside the field keeps the new name (the tap does not close the folder); Back, or a keyboard that Back closes, keeps the old name; an empty name keeps the old name. Names are 1 to 40 characters. With Lock layout, and in the recent apps of the action, the name does not change | `web/launcher/src/grid/FolderOverlay.tsx`, `web/launcher/src/grid/GridApp.tsx` |

## Use

- **Pages.** Home is the starting pane. Swipe sideways or up and down to the next pane on the map. The dots at the bottom of every pane show the map. Tap a dot to go there, or hold the dots, slide to any pane on the map and lift.
- **Apps.** Tap to open. Long-press for shortcuts, App info, Uninstall and Remove. Keep holding and move to drag.
- **Folders.** Drop an app on the centre of another app. Grid settings > Folder density sets how many apps a folder shows per cell. A small folder opens on tap. A larger folder shows its apps and scrolls them. In an open folder, drag a tile to reorder it, or drag it out of the folder to drop it on the grid. Tap outside the tiles to close it. Long-press a folder, then Resize, and drag the corner handle. In the open folder, tap the name to rename it.
- **Drag.** While a tile drags, the tiles under the drop place make room. The bar at the top has Remove, App info and Uninstall. After Remove, tap Undo.
- **Dock.** Drag apps, shortcuts, contacts and links into the bottom row.
- **Notifications.** Long-press an empty area > Grid settings > Notification dots, then Allow notification access. Long-press an app with a dot to see its notifications: tap one to open it, ✕ to dismiss it.
- **Recent apps.** Long-press an empty area > Add recent apps: a folder of the apps that you used last. Tap it once to allow Usage access. Tap the box to see them all, and tap the name there to rename it. Long-press it to resize or remove it.
- **Gestures.** Long-press an app, a folder or a dock app > Gestures: pick what a tap, a long press, a swipe up or a swipe down does. Long-press an empty area > Gestures for taps on the empty grid, swipes where no pane is, and Home on Home. A folder menu > "Show as its first app" makes a folder cover: a tap opens the first app, a swipe up opens the folder. An item's swipe wins over the swipe to the next pane.
- **App list.** Search, then press Enter to open the first match. Long-press for Add to Home and Hide.
- **Search.** Press Home on Home, or swipe up where no pane is below, or add a Search pane in Settings > Panes. Type: apps, shortcuts, sums, units, contacts and the web. Enter opens the first row. Tap Allow contacts to add contacts. With no query, search shows what you opened last. Long-press a result to add it to Home, or to remove it from the recent results.
- **Icons.** Settings > Icons: pick an icon pack, or import a Florb icon pack. Long-press an app > Change icon to pick one icon, or > Icon size… to make one app larger or smaller.
- **Settings.** Long-press an empty area of an app grid: Grid settings (columns, rows, icons, dock) or Launcher settings. In the app list, tap ⚙.
- **Remote control.** Settings > Remote control. Turn it on, then Sign in. If the server has another layout, pick the layout to keep. Change the layout from a computer in the layout editor at https://florb-sync.yarden-zamir.com/editor/, or with `bin/florb-remote.mjs` ([`docs/remote.md`](docs/remote.md)).
- **Android widgets.** Settings > Panes > tap an empty cell > Android widgets. On that pane, long-press an empty part to add a widget. Long-press a widget for Taller, Shorter, Reconfigure and Remove.
- **Websites.** In a browser, Share a page and pick "Add to Florb Launcher". Or tap an empty cell in Settings > Panes > Website.

## Websites

A website pane is a full browser view with its own cookies and storage. Sign-ins stay after restarts.

- Pages on the site's own hosts load in the pane. Sign-in pages (`signInHosts`, for example `github.com` and `*.cloudflareaccess.com`) load in the pane with a dark address bar. Check the address before you type a password. Tap the bar to cancel.
- Every other link opens in the browser or the matching app.
- Without "This pane can act as a launcher", the page can report only where it scrolls and its theme colour. It cannot open apps or read launcher data. The web view opens no local files.
- With it, the start page's origin gets the launcher bridge (R20). Turn it on only for a site that you trust.

### Make a launcher pane

A launcher pane is a web page that uses the bridge of `web/launcher/src/protocol.ts`. `web/launcher/src/bridge.ts` is the page side: copy it, or read the protocol and use `window.florb` directly.

1. Before the page's own scripts run, `window.__florbInit` holds the `LauncherState`: the pane id, the page map, the apps with icon addresses (and live icons, R36: draw them with `web/launcher/src/liveIcons.ts`), the stored data, the bar sizes and the theme (light or dark wallpaper, and the wallpaper's palette, R33).
2. Send `{"type":"hello","id":1}` with `window.florb.postMessage` first. The reply is the newest state; events follow on `window.florb.onmessage`.
3. Every request with an `id` gets a reply with `ok` and a `value` or an `error`.
4. A swipe on the pane where the map has no pane in that direction comes as a `swipe` event. A pane decides what it does; the bundled panes run their gestures (R27).
5. `recents` holds the apps that the person used last, after they allow Usage access (R31). A `recents` event brings changes; `openUsageAccess` opens the setting. `notifications` holds the dot count of each app (R32); a `notifications` event brings changes. Ask `{"type":"notifications","packageName":…}` for one app's notifications, and use `openNotification`, `dismissNotification` and `openNotificationAccess`.
6. `insets.bottom` is the navigation bar. The page dots float over the pane above it: keep clear of `insets.bottom + insets.dots` and nothing sits under the dots.
7. An element with `data-florb-swipe="up down"` (finger directions) takes those swipes from the pager, for example a tile with a swipe gesture.
8. To add rows to search (R34), send `{"type":"searchProvider","name":"Groceries"}` after hello, with an optional https `icon` for the rows. Each query comes as a `searchQuery` event with a `queryId`. Answer with `{"type":"searchResults","queryId":…,"items":[{"id":"milk","title":"Milk","subtitle":"2 left"}]}`: at most 8 items, ids unique, `parseProviderItems` in `protocol.ts` has the rules. An item can have an https `icon` (R46) and an https `url`; with `url`, the person can add the item to Home as a link (R47). When the person picks an item, Florb shows the pane and sends `searchOpen` with the `itemId`. A page that loads again sends `searchProvider` again.

Known limits, from Android and the sites, not from Florb:

- Google sign-in refuses embedded browsers. A site that offers only "Sign in with Google" cannot sign in inside a pane.
- Passkeys do not work inside an embedded browser unless the site's domain lists this app in `/.well-known/assetlinks.json`. Cloudflare Access runs its passkey check on Cloudflare's own domain, so a site that needs an Access passkey cannot finish sign-in inside a pane. Email codes and GitHub sign-in work.

## Icon packs

Florb uses two kinds of icon packs:

- **Android icon pack apps.** Packs for Nova, Lawnchair and ADW (an `appfilter.xml` in the app). Install one from a store. It shows in Settings > Icons.
- **Florb icon packs.** One JSON document. Paste it, or its https address, in Settings > Icons and tap Import icon pack.

An app gets its icon in this order (`resolveIcon` in `src/iconPack.ts`):

1. The user picked "Original icon" for the app: the app's own icon.
2. The user picked an icon for the app, and that icon draws.
3. The active pack has an icon for the app. A live icon of the pack (`live`, R36) shows over it, and the static icon stays for places that cannot draw a live icon (the layout editor).
4. The active pack has a fallback: the app's own icon in the pack's style (with `monochrome`, the app's monochrome layer in that colour).
5. The app's own icon.

An icon that does not draw (a bad image, a failed download) is left out, and the next step applies.

### Packs from an address

A pack imported from an https address keeps that address in `settings.iconPackSources`. An agent can also write an address there through the sync server. The phone downloads each listed pack when the address list changes and when the launcher starts. It stores the pack when it is missing or its `version` differs. Change `version` with every change of a pack. To make phones download a new version at once, also change the address, for example with `?v=<version>`. The download (`downloadPack` in `src/iconPack.ts`):

- uses https only, also after redirects, and sends no cookies;
- stops after 20 seconds, and refuses a body larger than the pack size limit;
- checks every rule of the pack format, and refuses a pack whose `id` differs from the listed id.

A pack image at an https address follows the existing image rules (at most 2 MiB).

### Packs in this repo

- `packs/neo-minimal/`: "Neo minimal", flat tiles in the tick3d neo-brutalism style. Every app in `apps.json` (the output of Share app list) gets a drawing from `ICONS` or a monogram; other apps get the fallback tile. `uv run packs/neo-minimal/make.py` writes `pack.json` and `preview.html`.

### Make a Florb icon pack

1. On the phone, open Settings > Apps > Share app list. Send the list to the pack maker.
2. Make the pack JSON from the list. Use the package names as keys of `icons`.
3. Put the JSON at an https address, or paste it in Settings > Icons.

The app list:

```json
{ "florbAppList": 1, "apps": [{ "label": "Chrome", "packageName": "com.android.chrome" }] }
```

The pack:

```json
{
  "florbIconPack": 1,
  "id": "paper",
  "name": "Paper",
  "version": "1.0",
  "icons": {
    "com.android.chrome": "data:image/svg+xml;base64,PHN2Zy4uLg==",
    "com.whatsapp": "https://example.com/icons/whatsapp.png"
  },
  "extras": { "chrome dark": "data:image/png;base64,iVBORw0KGgo..." },
  "fallback": { "background": "data:image/svg+xml;utf8,%3Csvg...%3E", "mask": null, "overlay": null, "scale": 0.7, "monochrome": "#000000" },
  "live": { "com.google.android.calendar": "<svg viewBox=\"0 0 100 100\"><text x=\"50\" y=\"70\">{day}</text></svg>" }
}
```

| Field | Rule |
|---|---|
| `florbIconPack` | Always `1`: the format version. |
| `id` | 1 to 40 lower-case letters, digits and dashes. Import a pack with the same id to replace it. |
| `name`, `version` | Text. Settings shows them. |
| `icons` | Icon by package name. Required, can be empty. |
| `extras` | Optional. More icons by any name (up to 100 characters). "Change icon" offers them. A name cannot also be an `icons` key. |
| `fallback` | Optional. How apps that are not in `icons` look: the app's own icon at `scale` (0.3 to 1), over `background`, under `overlay`. With `mask`, the app's icon shows only where the mask is opaque. At least one of the three images. With `monochrome` (`#rrggbb`), an app that has a monochrome icon layer (Android 13 and later) shows that layer in this colour instead of its full icon. |
| `live` | Optional. Live icons by package name, at most 50 (R36): SVG text of at most 100 000 characters. Florb replaces `{day}` (1 to 31), `{weekday}` (Fri), `{month}` (Nov), `{hour}` (0 to 23), `{minute}` (00 to 59), `{hourAngle}` and `{minuteAngle}` (degrees from 12 o'clock, for `rotate(…)`). Other braces stay. Keep a static icon for the same app in `icons` for the layout editor. |

An icon image is one of:

- `https://…` to a PNG, WebP, JPEG or SVG file of at most 2 MiB. Florb downloads it once.
- `data:image/png;base64,…`, `data:image/webp;base64,…` or `data:image/jpeg;base64,…`.
- `data:image/svg+xml;base64,…`, or `data:image/svg+xml;utf8,…` with the SVG percent-encoded.

Florb draws each icon as a 192 × 192 square. Give each SVG a `viewBox` and make it square. Florb clips the icon to the icon shape of Settings > App grid. For the least clipping, set Icon shape to square.

Limits: the JSON is at most 10 000 000 characters, with at most 3000 icons, and one image is at most 1 000 000 characters. For a large pack, use https images. `src/iconPack.ts` (`parseIconPack`) checks every rule and names the first problem.

## Return to your original launcher

1. Settings > Home app > Switch back to the original launcher.
2. Or Android Settings > Apps > Default apps > Home app.
3. Or uninstall Florb Launcher.

## Develop

Requires Node 22.11 or later, JDK 17 or later, and the Android SDK (platform 37, NDK 27.1).

```sh
npm ci
npm run typecheck && npx eslint . && npx jest
npm run test:web
cd android && ANDROID_HOME=~/Library/Android/sdk ./gradlew :app:testDebugUnitTest :app:assembleRelease -PreactNativeArchitectures=arm64-v8a && cd ..
scripts/check-apk.sh
```

`npm run test:web` checks the built launcher pages in headless Chromium (`scripts/web-checks.mjs`): page logic and layout that need no phone. Prefer it to the emulator. Use the emulator only for native views, WebView security headers, the bundle loader and touches across native and web views. It uses the `playwright-core` dev dependency and its `chrome-headless-shell` from the Playwright browser cache. Install that browser once: `npx playwright-core install --only-shell chromium`.

`scripts/check-apk.sh` fails when the APK misses the native side of a codegen module. If it fails, delete `android/app/.cxx` and build again. A stale `.cxx` cache once shipped a build that crashed on startup.

Gradle builds `web/launcher` with Vite (`npm run build:web`) into the APK assets. To work on the launcher pages in a browser, run `npm run build:web && npx vite preview web/launcher` and open `/launcher/grid.html`: without Florb, the pages keep their data in localStorage and show sample apps. To inspect the panes of a test build with `chrome://inspect`, add `-PflorbWebDebug=true` to the Gradle command. Never ship that build.

How it fits together:

- `MainActivity.kt` builds a `LauncherPager` with one `PaneView` per pane of the configuration, and an `AppWidgetPaneView` (`AppWidgets.kt`) per Android widget pane. A launcher pane gets a `LauncherBridge`; `MainActivity` answers its requests (`LauncherHost`).
- The configuration (`src/config.ts`) is one JSON document stored by the native side (`FlorbModule.kt`). JavaScript owns its schema; the native side reads the panes and writes the stored data of launcher panes (`appData`).
- React Native (`src/roots.tsx`) writes the starting layout, runs the sync, and sends the installed apps with their final icons to the native side (`src/launcherApps.ts`). The native side keeps the last list, so panes have it in their first paint.
- `PagerGestures.kt` decides who owns a gesture after the touch slop. Web pages report their scroll areas ahead of time. A drag in a launcher pane holds the pager through the bridge (`holdPager`).

## Known limits

- The copy of R49 is a full-screen bitmap (about 10 MB) that stays while the launcher is in the background. A return to another page than the one that left the screen gets no copy, so that page can show empty for a moment. Revisit if either shows on the phone.
- The release APK is signed with the React Native debug keystore, which is fine for side-loading. A store release needs a private key.
- arm64-v8a only. Remove `-PreactNativeArchitectures` to build all ABIs.
- Android widgets live only in an Android widget pane (R44), not on an app grid. Revisit if a grid needs a real widget.
- An Android widget pane has no scroll: a widget that does not fit is refused. Revisit if a pane needs more widgets than one screen holds.
- An Android widget does not get Florb's wallpaper colours (`setColorResources`). On Android 12 and later, widgets that use the system colours already follow the wallpaper. Revisit if a widget shows other colours than the grid with `colors: wallpaper`.
- A swipe off the map on an Android widget pane does nothing (no notifications, no refresh).
- A widget tile takes no touches. For a widget that takes touches, use a widget pane. Revisit if a tile needs a button.
- The policy of a widget does not cover WebRTC. A widget has no private data to send, so this is accepted. Revisit if widgets get data from the launcher.
- A signed bundle holds text files only (HTML, JavaScript, CSS). Revisit when the launcher pages need images or fonts.
- Florb checks bundle signatures with its own Ed25519 code (`Ed25519.kt`, tested against the JDK and RFC 8032), because Android 12 to 15 have no platform Ed25519 for a raw key. Revisit when minSdk is 33 or more.
- A bundle has no rollback guard: any bundle that Florb's key signed and that fits the app version loads, also an older one. Only the layout names the address. Revisit if the layout gets less trusted writers.
- The `reflow` key keeps a copy of every grid before a change of columns or rows, widget HTML too, so it counts twice against the data limit until the grids go back to that size or change. Revisit if a layout comes near the limit.
- A widget tile keeps running while its grid is off screen, like the rest of the grid page. Revisit if a tile widget animates.
- Icon packs are stored on the phone, not in the backup. The backup keeps the pack choice, the picked icons and the address of each pack that came from an address. After a restore, the phone downloads those packs again. Import a pasted pack again by hand.
- Android icon packs: Florb reads `appfilter.xml`, `drawable.xml`, `iconback`, `iconmask`, `iconupon`, `scale`, `calendar` and `dynamic-clock` (R36). A dynamic clock whose drawable is not a layer list of centred `RotateDrawable` hands shows its static icon. A clock's second hand does not move. Revisit if a pack that Yarden uses has another clock shape.
- A phone with Florb 2.3 or earlier cannot read a grid that holds a shortcut, contact or link tile: it shows that grid's data as broken. Update every phone before you add these tiles.
- Florb 2.6 reads only the layout of 2.6 (R50): a layout of 2.5 shows as broken grid data until `bin/florb-remote.mjs convert-2.6` runs, and a phone with 2.5 or earlier cannot read a converted layout. Update the phone first, then convert.
- Icons are dragged within one pane. To move an app to another grid, use the app list's "Add to Home", or remove it and add it there. Revisit if moving between grids is common.
- The stored data of one origin is at most 200 000 characters (240 000 from the sync server), with at most 200 keys and 20 origins. The sync server takes at most 512 KiB per write, so several large launcher sites together can be too big. Revisit when a second launcher site stores much data.
- Two panes of one origin write their own keys. Each grid writes only its `pane:<id>` key and the shared keys (`grid`, `dock`, `known`); a write that two panes make at the same moment keeps the last one.
- On the emulator, about one frame in six misses its deadline during a drag (a native page swipe: one in forty). The page itself keeps up; the time goes to drawing the WebView. Check on a phone.
