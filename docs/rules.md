# Rules

One rule model for Florb. Dynamic folders (README R70) use app rules; focus modes (README R82) use context rules. The code is in `web/launcher/src/rules/`. It is pure TypeScript without DOM types, so the phone, the layout editor and the tests run the same code.

## The model

- `rule.ts`: the types, the limits and the parser of a rule.
- `match.ts`: the facts that a rule reads (`RuleFacts`), the apps of a rule (`ruleApps`) and the Android access that a rule needs (`ruleNeeds`, `missingAccess`).
- `presets.ts`: the presets of Add dynamic folder, and the words of the rule editors.
- `categories.ts`: the category of an app: Android's category, else a built-in category for common apps.
- `tags.ts`: the tags of apps (README R71).
- `context.ts`: context rules (README R82): the types, the parser and the words. The phone tests them in `FocusRules.kt`.

An `AppRule` has these parts, in the order in which they act:

1. `conditions` and `match`: each condition tests one app. `all` needs every condition, `any` needs one. An empty list matches every app.
2. `hidden`: false leaves out the apps that the app list hides.
3. `exclude`: these apps never show.
4. `pinned`: these apps always show first, in their order, also when no condition matches them.
5. `sort`: the order of the other apps. Ties go A to Z, then by package name, so the order never jumps.
6. `limit`: the most apps, pinned apps too.

`matches(match, conditions, test)` in `rule.ts` combines conditions for every kind of rule. A new kind of rule uses it with its own condition type.

## Dynamic folders are folders

A dynamic folder (README R70) has every folder setting that can apply to apps that a rule picks. One menu, one panel and one drawing (`FolderTile.tsx`, `FolderOverlay.tsx`, `folderStyle.ts`) serve both kinds; only the tiles and the order differ.

| Folder setting | Dynamic folder |
|---|---|
| Name, rename by a tap on the name (README R52) | The same |
| Size (Resize) and the slots of the folder density (R40, R48) | The same |
| What larger boxes do with more apps (`overflow`) | The same |
| Show as its first app (`cover`, R28) | The same: the first app of the rule now, so it follows the rule |
| Gestures | The same |
| Style, outside and inside (`style`, R85) | The same, over `grid.dynamicStyle` |
| Lock layout | The same |
| Manual order of the apps (drag in the open folder, ↑ and ↓ in the editor) | None: the rule sorts the apps. Pin an app to put it first. The open folder and the editor panel say so |
| Add an app by a drop | A drop pins the app (R70) |
| Remove from folder, Out (editor) | Leave out of this folder, which adds it to `exclude` |
| Icon size of one app (R41) | None on either kind: in a folder, an app's icon size waits until it leaves the folder |

A dynamic folder has its own extras: Edit rules…, and the Android access that its rule needs.

## Facts and privacy

A rule reads only `RuleFacts`: the app list, the usage, the notification counts, the apps on Home, the tags and the time. The page builds the facts from what it has:

- The phone (`grid/dynamic.ts`, `phoneFacts`) has everything. Usage, install times, categories and notifications come from the native side (`RecentApps.kt`, `LauncherAppList`) to launcher panes only. They never go to the sync server or to websites.
- The layout editor (`web/editor/src/RuleFields.tsx`, `editorFacts`) has no usage and no notifications. It shows what it can compute and says that the phone fills the rest.

The layout holds only the rule.

## Extension points

- **A new app condition.** Add a member to `AppCondition` and its kind to `APP_CONDITION_KINDS` in `rule.ts`. TypeScript then names every switch that must handle it: the parser (`parseCondition`), the test (`test` in `match.ts`), the needs (`conditionNeeds`), the default (`newCondition`) and the words (`CONDITION_LABELS`, `conditionText`) in `presets.ts`, and the forms (`ConditionRow` in `grid/RuleSheet.tsx`, `ConditionFields` in `web/editor/src/RuleFields.tsx`).
- **A new fact.** Add a field to `RuleFacts` and fill it in `phoneFacts` and `editorFacts`. Data that must stay on the phone comes through the bridge state of launcher panes, never through the layout. A fact that needs an Android access adds a field to `RuleNeeds`, so the tile and the editor can say Allow.
- **A new context condition** (README R82). Add a member to `ContextCondition` and `CONTEXT_CONDITION_KINDS` in `context.ts`; TypeScript then names the parser, the words (`contextText`, `CONTEXT_LABELS`, `newContextCondition`) and the editor form (`WhenFields` in `web/editor/src/FocusPanel.tsx`). On the phone, add it to `FocusRules.Condition`, `FocusRules.parse` and `FocusRules.matches`, its fact to `FocusRules.Facts`, and a listener to `FocusContext` that runs only while a rule needs it. A condition that needs an Android access adds it to `FocusContext.missing` and `FOCUS_ACCESS`.
- **Why the phone tests context rules in Kotlin.** React Native's timers stop while another app is in front, so a JavaScript test would switch the mode only after Home shows, and the old mode would flash. `FocusContext` tests the rules in `onStart`, before the first frame. The names of Wi-Fi networks and Bluetooth devices also never reach a page.
- **A new order.** Add a member to `AppSort` and `APP_SORTS`, and a case in `compare` of `match.ts`.
- **Actions.** A focus mode is a context rule plus what it shows, and an automation (README R83) is a context rule plus a Florb action address (`web/launcher/src/focus.ts`). The phone tests the rules of both in `FocusContext`; `Automations.Gate` runs an action on the rule's edge, within its limits. Keep the rule part in this folder and the actions in `actions.ts` and `florbActions.ts`.

## Limits

- At most 10 conditions, 100 pinned and 100 left-out apps, and a limit of 1 to 100 apps (`RULE_LIMITS`).
- Android keeps usage events for some days and daily stats for about a week. The week and month windows of `AppUsage` come from weekly and monthly stats, so they can count some time from before the window.
- The built-in categories are a short list by package name. An app outside it that has no category of its own matches no category.
- A context rule has 1 to 10 conditions (`CONTEXT_LIMITS`). A Wi-Fi rule sees nothing without Location access, or while Location is off in Android's quick settings. A Bluetooth rule sees the audio devices that were connected at start (A2DP, headset) and every device that connects later. Revisit when a rule needs a device of another profile that was connected before the launcher started.
- No place condition yet. A circle on the map needs geofences: Google Play services (a new dependency) or Android's proximity alerts (a location watch that costs battery).
