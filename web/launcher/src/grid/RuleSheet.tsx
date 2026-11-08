import { useState } from 'preact/hooks';
import type { GridSettings } from '../model';
import { press } from '../press';
import { APP_CATEGORIES, USAGE_WINDOWS, type AppEntry } from '../protocol';
import { CATEGORY_LABELS } from '../rules/categories';
import { missingAccess, ruleApps, type RuleFacts } from '../rules/match';
import { CONDITION_LABELS, SORT_LABELS, WINDOW_LABELS, daysLabel, newCondition, newSort } from '../rules/presets';
import { APP_CONDITION_KINDS, APP_SORTS, RULE_LIMITS, USED_DAYS, withExclude, withPin, type AppCondition, type AppRule } from '../rules/rule';
import { allTags } from '../rules/tags';
import { call, notify } from '../store';
import { Sheet, SheetButton, Stepper, Toggle } from '../ui/Sheet';
import { TileIcon } from '../ui/TileIcon';
import { NOTIFICATION_ACCESS_TEXT, USAGE_ACCESS_TEXT } from './dynamic';

const INSTALLED_DAYS = [1, 3, 7, 14, 30, 90] as const;
/** The apps that the preview shows; the count says how many match. */
const PREVIEW_COUNT = 16;
const PREVIEW_ICON = 36;
const FOUND_COUNT = 6;

function tap(run: () => void) {
  return (event: PointerEvent) => press(event, { onTap: run });
}

/** Buttons for a few values with their own labels; the one that is set shows on. */
function Pick<T extends string | number>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ value: T; label: string }>; value: T | null; onChange: (value: T) => void }) {
  return (
    <div class="row wrap">
      <span class="row-label">{label}</span>
      <div class="choice">
        {options.map(option => (
          <button key={option.value} class={option.value === value ? 'on' : ''} onPointerDown={tap(() => onChange(option.value))}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The controls of one condition: its values, and ✕. */
function ConditionRow({ condition, tags, onChange, onRemove }: { condition: AppCondition; tags: ReadonlyArray<string>; onChange: (condition: AppCondition) => void; onRemove: () => void }) {
  const remove = (
    <button class="row-button" aria-label={`Remove ${CONDITION_LABELS[condition.kind]}`} onPointerDown={tap(onRemove)}>
      ✕
    </button>
  );
  const head = (
    <div class="row">
      <span class="row-label">{CONDITION_LABELS[condition.kind]}</span>
      {remove}
    </div>
  );
  switch (condition.kind) {
    case 'used':
      return (
        <div class="rule-condition">
          {head}
          <Pick label="Days" options={USED_DAYS.map(days => ({ value: days, label: daysLabel(days) }))} value={condition.days} onChange={days => onChange({ ...condition, days })} />
        </div>
      );
    case 'installed':
      return (
        <div class="rule-condition">
          {head}
          <Pick label="Days" options={INSTALLED_DAYS.map(days => ({ value: days, label: daysLabel(days) }))} value={condition.days} onChange={days => onChange({ ...condition, days })} />
          <Toggle label="Updates count too" value={condition.updates} onChange={updates => onChange({ ...condition, updates })} />
        </div>
      );
    case 'category':
      return (
        <div class="rule-condition">
          {head}
          <Pick label="Category" options={APP_CATEGORIES.map(category => ({ value: category, label: CATEGORY_LABELS[category] }))} value={condition.category} onChange={category => onChange({ ...condition, category })} />
        </div>
      );
    case 'tag': {
      const options = tags.some(tag => tag === condition.tag) ? tags : [condition.tag, ...tags];
      return (
        <div class="rule-condition">
          {head}
          <Pick label="Tag" options={options.map(tag => ({ value: tag, label: tag }))} value={condition.tag} onChange={tag => onChange({ ...condition, tag })} />
          {tags.length === 0 && <div class="row-detail">No app has a tag yet. Long-press an app, then Tags….</div>}
        </div>
      );
    }
    case 'label':
    case 'package':
      return (
        <div class="rule-condition">
          <div class="row">
            <span class="row-label">{CONDITION_LABELS[condition.kind]}</span>
            <input
              class="sheet-input"
              aria-label={CONDITION_LABELS[condition.kind]}
              maxLength={RULE_LIMITS.text}
              value={condition.text}
              onInput={event => {
                const text = event.currentTarget.value;
                // An empty field keeps the last text: a condition always has some.
                if (text.trim().length > 0) {
                  onChange({ ...condition, text });
                }
              }}
            />
            {remove}
          </div>
        </div>
      );
    case 'notOnHome':
    case 'notifications':
      return <div class="rule-condition">{head}</div>;
  }
}

/**
 * The rule editor of a dynamic folder (README R70): form controls only, and the apps that match at the top, live. Each
 * change saves at once, so the folder on the grid changes with it.
 */
export function RuleSheet({
  name,
  rule,
  facts,
  apps,
  grid,
  bottom,
  onChange,
  onClose,
}: {
  name: string;
  rule: AppRule;
  facts: RuleFacts;
  apps: ReadonlyMap<string, AppEntry>;
  grid: GridSettings;
  bottom: number;
  onChange: (rule: AppRule) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const matched = ruleApps(rule, facts);
  const missing = missingAccess(rule, facts);
  const tags = allTags(facts.tags);
  const labelOf = (packageName: string) => apps.get(packageName)?.label ?? packageName;
  const setCondition = (index: number, condition: AppCondition | null) =>
    onChange({ ...rule, conditions: condition === null ? rule.conditions.filter((_, other) => other !== index) : rule.conditions.map((old, other) => (other === index ? condition : old)) });
  const listChange = (next: AppRule | null) => (next === null ? notify(`A list holds at most ${RULE_LIMITS.apps} apps.`) : onChange(next));
  const needle = query.trim().toLocaleLowerCase();
  const found = needle === '' ? [] : facts.apps.filter(app => app.label.toLocaleLowerCase().includes(needle) || app.packageName.toLocaleLowerCase().includes(needle)).slice(0, FOUND_COUNT);
  const chips = (names: ReadonlyArray<string>, onRemove: (packageName: string) => void) => (
    <div class="choice rule-chips">
      {names.map(packageName => (
        <button key={packageName} aria-label={`Remove ${labelOf(packageName)}`} onPointerDown={tap(() => onRemove(packageName))}>
          {labelOf(packageName)} ✕
        </button>
      ))}
    </div>
  );

  return (
    <Sheet title={`Rules of ${name}`} bottom={bottom} onClose={onClose}>
      {/* The preview has a fixed height (styles.css), so the controls below never move when the matched apps change. */}
      <div class="rule-preview" aria-label="Apps that match">
        <div class="rule-preview-icons">
          {matched.slice(0, PREVIEW_COUNT).map(app => (
            <TileIcon key={app.packageName} tile={{ kind: 'app', packageName: app.packageName }} apps={apps} size={PREVIEW_ICON} shape={grid.iconShape} privateImages />
          ))}
        </div>
        <div class="row-detail">{matched.length === 0 ? 'No app matches now.' : matched.length === 1 ? '1 app matches now.' : `${matched.length} apps match now.`}</div>
      </div>
      {missing.usage && (
        <>
          <div class="row-detail">{USAGE_ACCESS_TEXT}</div>
          <SheetButton label="Allow usage access" onPress={() => call({ type: 'openUsageAccess' })} />
        </>
      )}
      {missing.notifications && (
        <>
          <div class="row-detail">{NOTIFICATION_ACCESS_TEXT}</div>
          <SheetButton label="Allow notification access" onPress={() => call({ type: 'openNotificationAccess' })} />
        </>
      )}

      <h3>Apps that</h3>
      <Pick
        label="Match"
        options={[
          { value: 'all', label: 'all conditions' },
          { value: 'any', label: 'any condition' },
        ]}
        value={rule.match}
        onChange={match => onChange({ ...rule, match })}
      />
      {rule.conditions.length === 0 && <div class="row-detail">No condition: every app matches.</div>}
      {rule.conditions.map((condition, index) => (
        <ConditionRow key={index} condition={condition} tags={tags} onChange={next => setCondition(index, next)} onRemove={() => setCondition(index, null)} />
      ))}
      {rule.conditions.length < RULE_LIMITS.conditions && (
        <Pick label="Add a condition" options={APP_CONDITION_KINDS.map(kind => ({ value: kind, label: CONDITION_LABELS[kind] }))} value={null} onChange={kind => onChange({ ...rule, conditions: [...rule.conditions, newCondition(kind, tags)] })} />
      )}
      <Toggle label="Hidden apps too" value={rule.hidden} onChange={hidden => onChange({ ...rule, hidden })} />

      <h3>Order</h3>
      <Pick label="Sort" options={APP_SORTS.map(by => ({ value: by, label: SORT_LABELS[by] }))} value={rule.sort.by} onChange={by => onChange({ ...rule, sort: newSort(by) })} />
      {rule.sort.by === 'usage' && (
        <Pick label="Time on screen" options={USAGE_WINDOWS.map(window => ({ value: window, label: WINDOW_LABELS[window] }))} value={rule.sort.window} onChange={window => onChange({ ...rule, sort: { by: 'usage', window } })} />
      )}
      <Stepper label="At most" value={rule.limit} range={RULE_LIMITS.limit} onChange={limit => onChange({ ...rule, limit })} />

      <h3>Pinned first</h3>
      {rule.pinned.length === 0 ? <div class="row-detail">None. Drop an app on the folder to pin it.</div> : chips(rule.pinned, packageName => onChange({ ...rule, pinned: rule.pinned.filter(other => other !== packageName) }))}
      <h3>Left out</h3>
      {rule.exclude.length === 0 ? <div class="row-detail">None.</div> : chips(rule.exclude, packageName => onChange({ ...rule, exclude: rule.exclude.filter(other => other !== packageName) }))}
      <input class="picker-filter" placeholder="Find an app to pin or leave out" value={query} onInput={event => setQuery(event.currentTarget.value)} />
      {found.map(app => (
        <div key={app.packageName} class="row">
          <span class="row-label">{app.label}</span>
          <button class="row-button" onPointerDown={tap(() => listChange(withPin(rule, app.packageName)))}>
            Pin
          </button>
          <button class="row-button" onPointerDown={tap(() => listChange(withExclude(rule, app.packageName)))}>
            Leave out
          </button>
        </div>
      ))}
    </Sheet>
  );
}
