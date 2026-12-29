/**
 * Search settings in the layout editor (README R64, R66, R76): the same layout key (`searchSettings`), the same schema
 * and the same rules as the phone's Search settings sheet (web/launcher/src/search/settings.ts). Every change stores only
 * what differs from the defaults (`toStored`) and must read back with `parseSearchSettings`, so the editor never writes
 * settings that the phone refuses.
 */
import { useState } from 'preact/hooks';
import type { Config } from '../../../src/config';
import { moveInList } from '../../launcher/src/grid';
import {
  CONTACT_DETAIL_CHOICES,
  DEFAULT_SEARCH_SETTINGS,
  ENGINES,
  HANDLER_KINDS,
  isEngineTemplate,
  LIMITED_GROUPS,
  ORDERED_GROUPS,
  RECENTS_KEEP,
  SEARCH_SOURCES,
  SWIPE_ACTION_NAMES,
  SWIPE_TYPES,
  withAllowed,
  withBlocked,
  withDefault,
  type Engine,
  type HandlerKind,
  type SearchSettings,
  type SwipeAction,
  type SwipeType,
} from '../../launcher/src/search/settings';
import { readSearchSettings, withSearchSettings, type Edit } from './layout';
import { appLabel, appOptions, type Apps } from './names';
import { Button, Field, SectionLabel, Segmented, Select, Stepper, Switch } from './ui';

/** A list of apps with ✕ to take one out, and a menu to add one. */
function AppListField({
  title,
  tip,
  packages,
  apps,
  installed,
  onAdd,
  onRemove,
}: {
  title: string;
  tip: string;
  packages: ReadonlyArray<string>;
  apps: Apps;
  installed: ReadonlyArray<string>;
  onAdd: (packageName: string) => void;
  onRemove: (packageName: string) => void;
}) {
  return (
    <div class="search-apps">
      {packages.length > 0 && (
        <div class="chips">
          {packages.map(packageName => (
            <button key={packageName} type="button" class="chip" data-tip={`Allow ${appLabel(apps, packageName)} again.`} onClick={() => onRemove(packageName)}>
              {appLabel(apps, packageName)} <span aria-hidden="true">✕</span>
            </button>
          ))}
        </div>
      )}
      <Select label={title} tip={tip} pick="Add an app…" options={appOptions(apps, installed.filter(name => !packages.includes(name)))} onChange={onAdd} />
    </div>
  );
}

function EngineFields({ engine, save }: { engine: Engine; save: (engine: Engine) => void }) {
  const [template, setTemplate] = useState(engine.kind === 'custom' ? engine.template : '');
  const [custom, setCustom] = useState(engine.kind === 'custom');
  const shown = custom || engine.kind === 'custom';
  return (
    <>
      <Segmented
        label="Engine"
        options={[
          ...ENGINES.map(entry => ({ value: entry.id as Engine['kind'], text: entry.label, tip: `Web search with ${entry.label}.` })),
          { value: 'custom' as const, text: 'Custom', tip: 'An https address of your own, with %s where the words go.' },
        ]}
        value={shown ? 'custom' : engine.kind}
        onChange={kind => {
          if (kind !== 'custom') {
            setCustom(false);
            save({ kind });
          } else if (isEngineTemplate(template)) {
            save({ kind, template });
          } else {
            // The custom engine takes effect once its address is valid, as on the phone.
            setCustom(true);
          }
        }}
      />
      {shown && (
        <Field
          label="Search address"
          tip="An https address with %s where the words go, for example https://example.com/search?q=%s."
          value={template}
          mono
          placeholder="https://example.com/search?q=%s"
          invalid={template !== '' && !isEngineTemplate(template)}
          onCommit={text => {
            setTemplate(text);
            if (isEngineTemplate(text)) {
              save({ kind: 'custom', template: text });
            }
          }}
        />
      )}
    </>
  );
}

export function SearchSettingsPanel({ config, apps, installed, edit }: { config: Config; apps: Apps; installed: ReadonlyArray<string>; edit: Edit }) {
  const read = readSearchSettings(config);
  if (read.kind === 'broken') {
    return (
      <div class="panel-body">
        <div class="banner error">The phone cannot read these search settings, so it uses the defaults: {read.message}</div>
        <Button danger tip="Replace the stored search settings with the defaults." onClick={() => edit(current => withSearchSettings(current, DEFAULT_SEARCH_SETTINGS))}>
          Reset to the defaults
        </Button>
      </div>
    );
  }
  const settings = read.settings;
  const save = (next: SearchSettings) => edit(current => withSearchSettings(current, next));
  const toggled = <T,>(set: ReadonlySet<T>, value: T, on: boolean): Set<T> => {
    const next = new Set(set);
    if (on) {
      next.add(value);
    } else {
      next.delete(value);
    }
    return next;
  };

  return (
    <div class="panel-body search-settings">
      <p class="muted small">The same settings as Search settings on the phone (R64). They sync with the layout.</p>

      <SectionLabel>Sources</SectionLabel>
      {SEARCH_SOURCES.map(source => (
        <Switch
          key={source.id}
          label={source.label}
          tip={`Search shows ${source.label.toLocaleLowerCase()}. Contacts and calendar also need the Android permission on the phone.`}
          checked={!settings.off.has(source.id)}
          onChange={on => save({ ...settings, off: toggled(settings.off, source.id, !on) })}
        />
      ))}

      <SectionLabel>Order</SectionLabel>
      <p class="muted small">Contacts, events and launcher panes always come after these groups, so no row moves when they come.</p>
      <ol class="plain-list search-order">
        {settings.order.map((group, index) => (
          <li key={group}>
            <span class="app-name">{ORDERED_GROUPS.find(entry => entry.id === group)?.label ?? group}</span>
            <span class="seg">
              <button type="button" aria-label={`Move ${group} up`} data-tip="Move this group up." disabled={index === 0} onClick={() => save({ ...settings, order: moveInList(settings.order, index, index - 1) })}>
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${group} down`}
                data-tip="Move this group down."
                disabled={index === settings.order.length - 1}
                onClick={() => save({ ...settings, order: moveInList(settings.order, index, index + 1) })}
              >
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>

      <SectionLabel>Most rows</SectionLabel>
      {LIMITED_GROUPS.map(group => (
        <Stepper
          key={group.id}
          label={group.label}
          tip={`At most this many rows of ${group.label.toLocaleLowerCase()} (1 to ${group.most}).`}
          value={settings.max[group.id]}
          min={1}
          max={group.most}
          onChange={value => save({ ...settings, max: { ...settings.max, [group.id]: value } })}
        />
      ))}

      <SectionLabel>Contacts</SectionLabel>
      {CONTACT_DETAIL_CHOICES.map(choice => (
        <Switch
          key={choice.id}
          label={choice.label}
          tip={`Contact rows show ${choice.label.toLocaleLowerCase()}.`}
          checked={settings.contactDetails.has(choice.id)}
          onChange={on => save({ ...settings, contactDetails: toggled(settings.contactDetails, choice.id, on) })}
        />
      ))}
      <Switch
        label="App buttons (WhatsApp, Telegram…)"
        tip="Contacts show a button for each app that has a data row for them, and person shortcuts of apps join the contact."
        checked={settings.contactApps}
        onChange={contactApps => save({ ...settings, contactApps })}
      />

      <SectionLabel>Web search</SectionLabel>
      <EngineFields engine={settings.engine} save={engine => save({ ...settings, engine })} />

      <SectionLabel>Recent results</SectionLabel>
      <Switch label="Remember what I open" tip="Opening a result puts it first in the recent results." checked={settings.recents.record} onChange={record => save({ ...settings, recents: { ...settings.recents, record } })} />
      <Stepper
        label="Keep"
        tip={`How many recent results search keeps (${RECENTS_KEEP.min} to ${RECENTS_KEEP.max}).`}
        value={settings.recents.keep}
        min={RECENTS_KEEP.min}
        max={RECENTS_KEEP.max}
        step={5}
        onChange={keep => save({ ...settings, recents: { ...settings.recents, keep } })}
      />

      <SectionLabel>Behaviour</SectionLabel>
      <Switch label="Enter opens the first result" tip="Enter on the keyboard opens the first row." checked={settings.enterOpensFirst} onChange={enterOpensFirst => save({ ...settings, enterOpensFirst })} />
      <Switch label="Keyboard at once" tip="The keyboard opens with the search panel." checked={settings.keyboardAtOnce} onChange={keyboardAtOnce => save({ ...settings, keyboardAtOnce })} />
      <Segmented
        label="Letters match"
        options={[
          { value: 'anywhere', text: 'Anywhere', tip: 'An app or a shortcut matches when its name holds the letters anywhere.' },
          { value: 'start', text: 'Word starts', tip: 'An app or a shortcut matches only at the start of a word.' },
        ]}
        value={settings.match}
        onChange={match => save({ ...settings, match })}
      />

      <SectionLabel>Apps for actions</SectionLabel>
      <p class="muted small">The editor does not know which apps can do each action. The phone uses Android's default when the chosen app cannot.</p>
      {HANDLER_KINDS.map(kind => (
        <HandlerFields key={kind.id} kind={kind.id} name={kind.label} settings={settings} apps={apps} installed={installed} save={save} />
      ))}

      <SectionLabel>Hidden from search</SectionLabel>
      <AppListField
        title="Hidden apps"
        tip="These apps show in no row and no button, and never open a search result."
        packages={settings.handlers.hidden}
        apps={apps}
        installed={installed}
        onAdd={app => save(withBlocked(settings, null, app))}
        onRemove={app => save(withAllowed(settings, null, app))}
      />

      <SectionLabel>Swipe actions</SectionLabel>
      {(Object.keys(SWIPE_TYPES) as SwipeType[]).map(type => (
        <div key={type} class="search-swipe">
          <span class="field-label">{SWIPE_TYPES[type].label}</span>
          {(['right', 'left'] as const).map(side => (
            <SwipeSelect key={side} type={type} side={side} settings={settings} save={save} />
          ))}
        </div>
      ))}
    </div>
  );
}

function HandlerFields({
  kind,
  name,
  settings,
  apps,
  installed,
  save,
}: {
  kind: HandlerKind;
  name: string;
  settings: SearchSettings;
  apps: Apps;
  installed: ReadonlyArray<string>;
  save: (settings: SearchSettings) => void;
}) {
  const chosen = settings.handlers.defaults[kind];
  return (
    <div class="search-handler">
      <Select
        label={name}
        tip={`The app that search uses for ${name.toLocaleLowerCase()}.`}
        value={chosen}
        options={[['', 'Android default'], ...(chosen === undefined || installed.includes(chosen) ? [] : [[chosen, `${appLabel(apps, chosen)} (not installed)`] as const]), ...appOptions(apps, installed)]}
        onChange={app => save(withDefault(settings, kind, app === '' ? null : app))}
      />
      <AppListField
        title={`Never use for ${name.toLocaleLowerCase()}`}
        tip={`No button of these apps shows for ${name.toLocaleLowerCase()}, and the phone never picks them.`}
        packages={settings.handlers.blocked[kind] ?? []}
        apps={apps}
        installed={installed}
        onAdd={app => save(withBlocked(settings, kind, app))}
        onRemove={app => save(withAllowed(settings, kind, app))}
      />
    </div>
  );
}

function SwipeSelect({ type, side, settings, save }: { type: SwipeType; side: 'right' | 'left'; settings: SearchSettings; save: (settings: SearchSettings) => void }) {
  const actions: ReadonlyArray<SwipeAction> = SWIPE_TYPES[type].actions;
  const name = side === 'right' ? 'Swipe right' : 'Swipe left';
  return (
    <Select
      label={name}
      tip={`What a ${name.toLocaleLowerCase()} on a row of ${SWIPE_TYPES[type].label.toLocaleLowerCase()} does.`}
      value={settings.swipes[type][side] ?? ''}
      options={[['', 'None'], ...actions.map(action => [action, SWIPE_ACTION_NAMES[action]] as const)]}
      onChange={value => save({ ...settings, swipes: { ...settings.swipes, [type]: { ...settings.swipes[type], [side]: actions.find(action => action === value) ?? null } } })}
    />
  );
}
