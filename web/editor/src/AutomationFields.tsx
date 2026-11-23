/**
 * Automations in the layout editor (README R83): "when <rule> then <Florb action>". The action is a `florb://action/`
 * address of README R60, made with the same code as the Florb actions list (`florbUri`).
 */
import { useState } from 'preact/hooks';
import { isOnMap, launcherPaneKind, type Config } from '../../../src/config';
import { AUTOMATION_ACTIONS, AUTOMATION_LIMITS, actionKindOf, isModeId, type Automation, type FocusData } from '../../launcher/src/focus';
import { MINI_SIZES, florbUri, type ActionTarget, type FlorbActionKind } from '../../launcher/src/florbActions';
import type { LauncherData } from '../../launcher/src/model';
import type { AppEntry, MiniSizeName } from '../../launcher/src/protocol';
import { newContextCondition } from '../../launcher/src/rules/context';
import { WhenFields } from './WhenFields';
import { Button, Field, SectionLabel } from './ui';

const AUTOMATION_NOTE =
  'The phone runs the action when the rule starts to match, at most once in 10 minutes per automation and 10 times an hour in all. Focus actions and Lock run at once; the other actions wait until the launcher is on screen, so an automation never takes you out of an app.';

/** A free automation id from its name, like a mode id. */
function newId(name: string, taken: ReadonlyArray<string>): string {
  const base =
    [...name.toLowerCase()]
      .map(char => (isModeId(char) ? char : '-'))
      .join('')
      .split('-')
      .filter(part => part !== '')
      .join('-')
      .slice(0, 30) || 'automation';
  let id = base;
  for (let n = 2; taken.includes(id); n++) {
    id = `${base}-${n}`;
  }
  return id;
}

type Apps = { readonly apps: ReadonlyMap<string, AppEntry>; readonly installed: ReadonlyArray<string> };

export function AutomationFields({ focus, config, data, apps, onChange }: { focus: FocusData; config: Config; data: LauncherData; apps: Apps; onChange: (automations: ReadonlyArray<Automation>) => void }) {
  const [name, setName] = useState('');
  const set = (next: Automation) => onChange(focus.automations.map(each => (each.id === next.id ? next : each)));
  const add = () => {
    if (name.trim() === '') {
      return;
    }
    const automation: Automation = {
      id: newId(name, focus.automations.map(each => each.id)),
      name: name.trim().slice(0, 30),
      when: { match: 'all', conditions: [newContextCondition('headphones')] },
      then: 'florb://action/notifications',
    };
    onChange([...focus.automations, automation]);
    setName('');
  };
  return (
    <div class="focus-automations">
      <SectionLabel>Automations</SectionLabel>
      <p class="muted small">{AUTOMATION_NOTE}</p>
      {focus.automations.map(automation => (
        <div key={automation.id} class="focus-automation panel-body" data-automation={automation.id}>
          <div class="item-head field-and-button">
            <Field label="Name" tip="The name of the automation." value={automation.name} onCommit={text => text.trim() !== '' && set({ ...automation, name: text.slice(0, 30) })} />
            <Button danger tip="Remove this automation." onClick={() => onChange(focus.automations.filter(each => each !== automation))}>
              Remove
            </Button>
          </div>
          <WhenFields title="When" note="The action runs when this rule starts to match." required rule={automation.when} onChange={when => when !== undefined && set({ ...automation, when })} />
          <ThenFields address={automation.then} focus={focus} config={config} data={data} apps={apps} onChange={then => set({ ...automation, then })} />
        </div>
      ))}
      {focus.automations.length < AUTOMATION_LIMITS.automations && (
        <div class="focus-add">
          <Field label="New automation" tip="The name of the new automation, for example Headphones open music." value={name} placeholder="Headphones" onCommit={setName} />
          <Button tip="Add an automation with this name." disabled={name.trim() === ''} onClick={add}>
            Add automation
          </Button>
        </div>
      )}
    </div>
  );
}

/** "Then": a Florb action and what it needs. The address changes once the action has all that it needs. */
function ThenFields({ address, focus, config, data, apps, onChange }: { address: string; focus: FocusData; config: Config; data: LauncherData; apps: Apps; onChange: (address: string) => void }) {
  const [kind, setKind] = useState(actionKindOf(address) ?? 'notifications');
  const [paneId, setPaneId] = useState('');
  const [size, setSize] = useState<MiniSizeName>('medium');
  const action = AUTOMATION_ACTIONS.find(each => each.kind === kind);
  const build = (target: ActionTarget, of: FlorbActionKind | undefined = action) => of !== undefined && onChange(florbUri(of, target));
  const onMap = config.panes.filter(isOnMap);
  const grids = onMap.filter(pane => launcherPaneKind(pane) === 'grid');
  const folders = (data.panes[paneId]?.items ?? []).filter(item => item.tile.kind === 'folder');
  return (
    <>
      <SectionLabel>Then</SectionLabel>
      <label class="field-row" data-tip="The Florb action that runs. README R60 lists them.">
        <span class="field-label">Action</span>
        <select
          value={kind}
          data-then
          onChange={event => {
            const next = AUTOMATION_ACTIONS.find(each => each.kind === event.currentTarget.value);
            setKind(event.currentTarget.value);
            setPaneId('');
            if (next?.needs === 'none') {
              build({ needs: 'none' }, next);
            }
          }}
        >
          {AUTOMATION_ACTIONS.map(each => (
            <option key={each.kind} value={each.kind}>
              {each.label}
            </option>
          ))}
        </select>
      </label>
      {action?.needs === 'pane' && (
        <label class="field-row">
          <span class="field-label">Pane</span>
          <select value="" onChange={event => {
            const pane = onMap.find(each => each.id === event.currentTarget.value);
            if (pane !== undefined) build({ needs: 'pane', paneId: pane.id });
          }}>
            <option value="">Pick a pane…</option>
            {onMap.map(pane => <option key={pane.id} value={pane.id}>{pane.label}</option>)}
          </select>
        </label>
      )}
      {action?.needs === 'miniPane' && (
        <>
          <label class="field-row">
            <span class="field-label">Size</span>
            <select value={size} onChange={event => setSize(event.currentTarget.value as MiniSizeName)}>
              {MINI_SIZES.map(each => <option key={each.name} value={each.name}>{each.label}</option>)}
            </select>
          </label>
          <label class="field-row">
            <span class="field-label">Pane</span>
            <select value="" onChange={event => event.currentTarget.value !== '' && build({ needs: 'miniPane', paneId: event.currentTarget.value, size })}>
              <option value="">Pick a pane…</option>
              {config.panes.map(pane => <option key={pane.id} value={pane.id}>{pane.label}</option>)}
            </select>
          </label>
        </>
      )}
      {action?.needs === 'folder' && (
        <>
          <label class="field-row">
            <span class="field-label">Grid</span>
            <select value={paneId} onChange={event => setPaneId(event.currentTarget.value)}>
              <option value="">Pick a grid…</option>
              {grids.map(pane => <option key={pane.id} value={pane.id}>{pane.label}</option>)}
            </select>
          </label>
          {paneId !== '' && (
            <label class="field-row">
              <span class="field-label">Folder</span>
              <select value="" onChange={event => event.currentTarget.value !== '' && build({ needs: 'folder', paneId, itemId: event.currentTarget.value })}>
                <option value="">Pick a folder…</option>
                {folders.map(item => <option key={item.id} value={item.id}>{item.tile.kind === 'folder' ? item.tile.name : item.id}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      {action?.needs === 'focus' && (
        <label class="field-row">
          <span class="field-label">Mode</span>
          <select value="" onChange={event => event.currentTarget.value !== '' && build({ needs: 'focus', mode: event.currentTarget.value })}>
            <option value="">Pick a mode…</option>
            {focus.modes.map(mode => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
          </select>
        </label>
      )}
      {action?.needs === 'app' && (
        <label class="field-row">
          <span class="field-label">App</span>
          <select value="" onChange={event => event.currentTarget.value !== '' && build({ needs: 'app', packageName: event.currentTarget.value })}>
            <option value="">Pick an app…</option>
            {apps.installed.map(packageName => <option key={packageName} value={packageName}>{apps.apps.get(packageName)?.label ?? packageName}</option>)}
          </select>
        </label>
      )}
      <p class="muted small mono" data-then-address>
        {address}
      </p>
    </>
  );
}
