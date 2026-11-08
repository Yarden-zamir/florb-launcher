# Rules

One rule model for Florb (README R70). Dynamic folders use it now. Focus modes and context layouts can use it later. The code is in `web/launcher/src/rules/`. It is pure TypeScript without DOM types, so the phone, the layout editor and the tests run the same code.

## The model

- `rule.ts`: the types, the limits and the parser of a rule.
- `match.ts`: the facts that a rule reads (`RuleFacts`), the apps of a rule (`ruleApps`) and the Android access that a rule needs (`ruleNeeds`, `missingAccess`).
- `presets.ts`: the presets of Add dynamic folder, and the words of the rule editors.
- `categories.ts`: the category of an app: Android's category, else a built-in category for common apps.
- `tags.ts`: the tags of apps (README R71).

An `AppRule` has these parts, in the order in which they act:

1. `conditions` and `match`: each condition tests one app. `all` needs every condition, `any` needs one. An empty list matches every app.
2. `hidden`: false leaves out the apps that the app list hides.
3. `exclude`: these apps never show.
4. `pinned`: these apps always show first, in their order, also when no condition matches them.
5. `sort`: the order of the other apps. Ties go A to Z, then by package name, so the order never jumps.
6. `limit`: the most apps, pinned apps too.

`matches(match, conditions, test)` in `rule.ts` combines conditions for every kind of rule. A new kind of rule uses it with its own condition type.

## Facts and privacy

A rule reads only `RuleFacts`: the app list, the usage, the notification counts, the apps on Home, the tags and the time. The page builds the facts from what it has:

- The phone (`grid/dynamic.ts`, `phoneFacts`) has everything. Usage, install times, categories and notifications come from the native side (`RecentApps.kt`, `LauncherAppList`) to launcher panes only. They never go to the sync server or to websites.
- The layout editor (`web/editor/src/RuleFields.tsx`, `editorFacts`) has no usage and no notifications. It shows what it can compute and says that the phone fills the rest.

The layout holds only the rule.

## Extension points

- **A new app condition.** Add a member to `AppCondition` and its kind to `APP_CONDITION_KINDS` in `rule.ts`. TypeScript then names every switch that must handle it: the parser (`parseCondition`), the test (`test` in `match.ts`), the needs (`conditionNeeds`), the default (`newCondition`) and the words (`CONDITION_LABELS`, `conditionText`) in `presets.ts`, and the forms (`ConditionRow` in `grid/RuleSheet.tsx`, `ConditionFields` in `web/editor/src/RuleFields.tsx`).
- **A new fact.** Add a field to `RuleFacts` and fill it in `phoneFacts` and `editorFacts`. Data that must stay on the phone comes through the bridge state of launcher panes, never through the layout. A fact that needs an Android access adds a field to `RuleNeeds`, so the tile and the editor can say Allow.
- **Context conditions** (time, place, Wi-Fi, Bluetooth, charging) test the moment, not an app. Add a second union, for example `ContextCondition`, with its own `test(condition, context)`, and combine it with `matches`. A rule that has both gets a `when` list next to `conditions`: the rule acts only while `when` matches. The phone sends the context facts as bridge state, like `recents`.
- **A new order.** Add a member to `AppSort` and `APP_SORTS`, and a case in `compare` of `match.ts`.
- **Actions.** A focus mode or a context layout is a rule plus what it does: for example `{when, then: Action[]}` with the actions of `actions.ts`. Keep the rule part in this folder and the actions in `actions.ts`.

## Limits

- At most 10 conditions, 100 pinned and 100 left-out apps, and a limit of 1 to 100 apps (`RULE_LIMITS`).
- Android keeps usage events for some days and daily stats for about a week. The week and month windows of `AppUsage` come from weekly and monthly stats, so they can count some time from before the window.
- The built-in categories are a short list by package name. An app outside it that has no category of its own matches no category.
