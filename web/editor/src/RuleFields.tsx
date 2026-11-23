/**
 * The rule editor of a dynamic folder in the layout editor (README R70): the same rule model as the phone's sheet
 * (web/launcher/src/rules), with the editor's controls. The preview uses what the editor knows: names, package names,
 * the built-in categories, tags and the grids. Usage, install dates, Android's categories and notifications stay on
 * the phone, so rules that read them show their apps only there.
 */
import { APP_CATEGORIES, USAGE_WINDOWS, type AppEntry } from '../../launcher/src/protocol';
import type { LauncherData } from '../../launcher/src/model';
import { CATEGORY_LABELS } from '../../launcher/src/rules/categories';
import { ruleApps, ruleNeeds, type RuleFacts } from '../../launcher/src/rules/match';
import { CONDITION_LABELS, SORT_LABELS, WINDOW_LABELS, daysLabel, newCondition, newSort } from '../../launcher/src/rules/presets';
import { APP_CONDITION_KINDS, APP_SORTS, MATCHES, RULE_LIMITS, USED_DAYS, withExclude, withPin, type AppCondition, type AppRule } from '../../launcher/src/rules/rule';
import { allTags } from '../../launcher/src/rules/tags';
import { homePackages } from '../../launcher/src/grid/dynamic';
import { TileIcon } from '../../launcher/src/ui/TileIcon';
import { Button, Field, SectionLabel, Segmented, Stepper, Switch } from './ui';

const INSTALLED_DAYS = [1, 3, 7, 14, 30, 90] as const;
const PREVIEW_COUNT = 24;

/** The facts that the editor has: no usage, no notifications. */
export function editorFacts(apps: ReadonlyMap<string, AppEntry>, data: LauncherData): RuleFacts {
  return {
    apps: [...apps.values()],
    recents: { access: false, apps: [], usage: {} },
    notifications: { access: false, counts: {} },
    onHome: homePackages(data),
    tags: data.tags,
    now: Date.now(),
  };
}

/** `Segmented` for numbers: the values go through their text. */
function NumberChoice({ label, values, value, text, onChange }: { label: string; values: ReadonlyArray<number>; value: number; text: (value: number) => string; onChange: (value: number) => void }) {
  const options = (values.includes(value) ? values : [value, ...values]).map(option => ({ value: String(option), text: text(option), tip: text(option) }));
  return <Segmented label={label} options={options} value={String(value)} onChange={next => onChange(Number(next))} />;
}

function ConditionFields({ condition, tags, onChange }: { condition: AppCondition; tags: ReadonlyArray<string>; onChange: (condition: AppCondition) => void }) {
  switch (condition.kind) {
    case 'used':
      return (
        <NumberChoice
          label="Days"
          values={USED_DAYS}
          value={condition.days}
          text={daysLabel}
          onChange={days => {
            const match = USED_DAYS.find(option => option === days);
            if (match === undefined) {
              throw new RangeError(`${days} is not a day count of "used"`);
            }
            onChange({ ...condition, days: match });
          }}
        />
      );
    case 'installed':
      return (
        <>
          <NumberChoice label="Days" values={INSTALLED_DAYS} value={condition.days} text={daysLabel} onChange={days => onChange({ ...condition, days })} />
          <Switch label="Updates count too" tip="An app that updated in these days matches too." checked={condition.updates} onChange={updates => onChange({ ...condition, updates })} />
        </>
      );
    case 'category':
      return (
        <Segmented
          label="Category"
          options={APP_CATEGORIES.map(category => ({ value: category, text: CATEGORY_LABELS[category], tip: `Apps of the category ${CATEGORY_LABELS[category]}.` }))}
          value={condition.category}
          onChange={category => onChange({ ...condition, category })}
        />
      );
    case 'tag': {
      const options = tags.includes(condition.tag) ? tags : [condition.tag, ...tags];
      return (
        <>
          <Segmented label="Tag" options={options.map(tag => ({ value: tag, text: tag, tip: `Apps with the tag ${tag}.` }))} value={condition.tag} onChange={tag => onChange({ ...condition, tag })} />
          <Field label="Other tag" tip="A tag that no app has yet." value="" placeholder="Tag" onCommit={tag => tag.trim() !== '' && onChange({ ...condition, tag: tag.trim().slice(0, RULE_LIMITS.tag) })} />
        </>
      );
    }
    case 'label':
    case 'package':
      return <Field label="Text" tip="The text in any case." value={condition.text} onCommit={text => text.trim() !== '' && onChange({ ...condition, text: text.slice(0, RULE_LIMITS.text) })} />;
    case 'notOnHome':
    case 'notifications':
      return null;
  }
}

export function RuleFields({ rule, apps, data, onChange }: { rule: AppRule; apps: ReadonlyMap<string, AppEntry>; data: LauncherData; onChange: (rule: AppRule) => void }) {
  const facts = editorFacts(apps, data);
  const matched = ruleApps(rule, facts);
  const needs = ruleNeeds(rule);
  const tags = allTags(data.tags);
  const labelOf = (packageName: string) => apps.get(packageName)?.label ?? packageName;
  const setCondition = (index: number, condition: AppCondition | null) =>
    onChange({ ...rule, conditions: condition === null ? rule.conditions.filter((_, other) => other !== index) : rule.conditions.map((old, other) => (other === index ? condition : old)) });
  const appList = (names: ReadonlyArray<string>, tip: string, label: string, onRemove: (packageName: string) => void) => (
    <ul class="plain-list">
      {names.map(packageName => (
        <li key={packageName}>
          <TileIcon tile={{ kind: 'app', packageName }} apps={apps} size={26} shape={data.grid.iconShape} privateImages={false} />
          <span class="app-name">{labelOf(packageName)}</span>
          <Button tip={tip} label={`${label} ${labelOf(packageName)}`} onClick={() => onRemove(packageName)}>
            ✕
          </Button>
        </li>
      ))}
    </ul>
  );
  const change = (next: AppRule | null) => next !== null && onChange(next);

  return (
    <>
      <SectionLabel>Apps that match here</SectionLabel>
      <div class="rule-preview">
        {matched.slice(0, PREVIEW_COUNT).map(app => (
          <TileIcon key={app.packageName} tile={{ kind: 'app', packageName: app.packageName }} apps={apps} size={30} shape={data.grid.iconShape} privateImages={false} />
        ))}
      </div>
      <p class="muted small">
        {needs.usage || needs.notifications
          ? 'This rule reads app use or notifications. They stay on the phone, so only the phone shows its apps.'
          : `${matched.length} apps match in the editor. The phone also knows Android's categories and install dates.`}
      </p>

      <SectionLabel>Conditions</SectionLabel>
      <Segmented
        label="Match"
        options={MATCHES.map(match => ({ value: match, text: match === 'all' ? 'All' : 'Any', tip: match === 'all' ? 'An app matches every condition.' : 'An app matches one condition or more.' }))}
        value={rule.match}
        onChange={match => onChange({ ...rule, match })}
      />
      {rule.conditions.length === 0 && <p class="muted small">No condition: every app matches.</p>}
      {rule.conditions.map((condition, index) => (
        <div key={index} class="rule-condition">
          <div class="item-head">
            <span class="field-label">{CONDITION_LABELS[condition.kind]}</span>
            <Button tip="Remove this condition." onClick={() => setCondition(index, null)}>
              Remove
            </Button>
          </div>
          <ConditionFields condition={condition} tags={tags} onChange={next => setCondition(index, next)} />
        </div>
      ))}
      {rule.conditions.length < RULE_LIMITS.conditions && (
        <div class="button-row wrap">
          {APP_CONDITION_KINDS.map(kind => (
            <Button key={kind} tip={`Add the condition "${CONDITION_LABELS[kind]}".`} onClick={() => onChange({ ...rule, conditions: [...rule.conditions, newCondition(kind, tags)] })}>
              + {CONDITION_LABELS[kind]}
            </Button>
          ))}
        </div>
      )}
      <Switch label="Hidden apps too" tip="Apps that the app list hides can match too." checked={rule.hidden} onChange={hidden => onChange({ ...rule, hidden })} />

      <SectionLabel>Order</SectionLabel>
      <Segmented label="Sort" options={APP_SORTS.map(by => ({ value: by, text: SORT_LABELS[by], tip: `${SORT_LABELS[by]} first.` }))} value={rule.sort.by} onChange={by => onChange({ ...rule, sort: newSort(by) })} />
      {rule.sort.by === 'usage' && (
        <Segmented
          label="Time on screen"
          options={USAGE_WINDOWS.map(window => ({ value: window, text: WINDOW_LABELS[window], tip: `Time on screen ${WINDOW_LABELS[window]}.` }))}
          value={rule.sort.window}
          onChange={window => onChange({ ...rule, sort: { by: 'usage', window } })}
        />
      )}
      <Stepper label="At most" tip="The most apps in the folder, pinned apps too." value={rule.limit} min={RULE_LIMITS.limit[0]} max={RULE_LIMITS.limit[1]} onChange={limit => onChange({ ...rule, limit })} />

      <SectionLabel>Pinned first</SectionLabel>
      {rule.pinned.length === 0 && <p class="muted small">None. Drop an app from the list on the folder to pin it.</p>}
      {appList(rule.pinned, 'Unpin this app.', 'Unpin', packageName => onChange({ ...rule, pinned: rule.pinned.filter(other => other !== packageName) }))}
      <SectionLabel>Left out</SectionLabel>
      {rule.exclude.length === 0 && <p class="muted small">None.</p>}
      {appList(rule.exclude, 'Show this app again when it matches.', 'Show again', packageName => onChange({ ...rule, exclude: rule.exclude.filter(other => other !== packageName) }))}
      {matched.length > 0 && (
        <>
          <SectionLabel>Leave out a matched app</SectionLabel>
          <ul class="plain-list">
            {matched
              .filter(app => !rule.pinned.includes(app.packageName))
              .slice(0, PREVIEW_COUNT)
              .map(app => (
                <li key={app.packageName}>
                  <TileIcon tile={{ kind: 'app', packageName: app.packageName }} apps={apps} size={26} shape={data.grid.iconShape} privateImages={false} />
                  <span class="app-name">{app.label}</span>
                  <Button tip="Pin this app first." onClick={() => change(withPin(rule, app.packageName))}>
                    Pin
                  </Button>
                  <Button tip="Never show this app in the folder." onClick={() => change(withExclude(rule, app.packageName))}>
                    Leave out
                  </Button>
                </li>
              ))}
          </ul>
        </>
      )}
    </>
  );
}
