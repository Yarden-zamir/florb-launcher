/**
 * Automations in the layout editor (README R83): "when <rule> then <Florb action>". The action is a `florb://action/`
 * address of README R60, made with the same code as the Florb actions list (`florbUri`).
 */
import { useState } from 'preact/hooks';
import { isOnMap, launcherPaneKind, type Config, type PaneSpec } from '../../../src/config';
import { AUTOMATION_ACTIONS, AUTOMATION_LIMITS, actionKindOf, newMode, type Automation, type FocusData } from '../../launcher/src/focus';
import { MINI_SIZES, florbUri, type ActionTarget, type FlorbActionKind } from '../../launcher/src/florbActions';
import type { LauncherData } from '../../launcher/src/model';
import type { MiniSizeName } from '../../launcher/src/protocol';
import { newContextCondition } from '../../launcher/src/rules/context';
import { WhenFields } from './WhenFields';
import { appOptions, paneLabel, type Apps } from './names';
import { Button, Field, SectionLabel, Select } from './ui';

const AUTOMATION_NOTE =
  'The phone runs the action when the rule starts to match, at most once in 10 minutes per automation and 10 times an hour in all. Focus actions and Lock run at once; the other actions wait until the launcher is on screen, so an automation never takes you out of an app.';

export function AutomationFields({ focus, config, data, apps, installed, onChange }: { focus: FocusData; config: Config; data: LauncherData; apps: Apps; installed: ReadonlyArray<string>; onChange: (automations: ReadonlyArray<Automation>) => void }) {
  const [name, setName] = useState('');
  const set = (next: Automation) => onChange(focus.automations.map(each => (each.id === next.id ? next : each)));
  const add = () => {
    // The id and the name follow the rules of a mode.
    const { id, name: label } = newMode(name, focus.automations.map(each => each.id));
    const automation: Automation = {
      id,
      name: label,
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
          <ThenFields address={automation.then} focus={focus} config={config} data={data} apps={apps} installed={installed} onChange={then => set({ ...automation, then })} />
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
function ThenFields({ address, focus, config, data, apps, installed, onChange }: { address: string; focus: FocusData; config: Config; data: LauncherData; apps: Apps; installed: ReadonlyArray<string>; onChange: (address: string) => void }) {
  const [kind, setKind] = useState(actionKindOf(address) ?? 'notifications');
  const [paneId, setPaneId] = useState('');
  const [size, setSize] = useState<MiniSizeName>('medium');
  const action = AUTOMATION_ACTIONS.find(each => each.kind === kind);
  const build = (target: ActionTarget, of: FlorbActionKind | undefined = action) => of !== undefined && onChange(florbUri(of, target));
  const paneOptions = (panes: ReadonlyArray<PaneSpec>) => panes.map(pane => [pane.id, paneLabel(pane)] as const);
  const onMap = config.panes.filter(isOnMap);
  const folders = (data.panes[paneId]?.items ?? []).flatMap(({ id, tile }) => (tile.kind === 'folder' ? [[id, tile.name] as const] : []));
  return (
    <>
      <SectionLabel>Then</SectionLabel>
      <Select
        label="Action"
        tip="The Florb action that runs. README R60 lists them."
        value={kind}
        options={AUTOMATION_ACTIONS.map(each => [each.kind, each.label])}
        onChange={value => {
          const next = AUTOMATION_ACTIONS.find(each => each.kind === value);
          setKind(value);
          setPaneId('');
          if (next?.needs === 'none') {
            build({ needs: 'none' }, next);
          }
        }}
      />
      {action?.needs === 'pane' && <Select label="Pane" pick="Pick a pane…" options={paneOptions(onMap)} onChange={id => build({ needs: 'pane', paneId: id })} />}
      {action?.needs === 'miniPane' && (
        <>
          <Select label="Size" value={size} options={MINI_SIZES.map(each => [each.name, each.label])} onChange={name => setSize(name as MiniSizeName)} />
          <Select label="Pane" pick="Pick a pane…" options={paneOptions(config.panes)} onChange={id => build({ needs: 'miniPane', paneId: id, size })} />
        </>
      )}
      {action?.needs === 'folder' && (
        <>
          <Select label="Grid" value={paneId} options={[['', 'Pick a grid…'], ...paneOptions(onMap.filter(pane => launcherPaneKind(pane) === 'grid'))]} onChange={setPaneId} />
          {paneId !== '' && <Select label="Folder" pick="Pick a folder…" options={folders} onChange={itemId => build({ needs: 'folder', paneId, itemId })} />}
        </>
      )}
      {action?.needs === 'focus' && <Select label="Mode" pick="Pick a mode…" options={focus.modes.map(mode => [mode.id, mode.name])} onChange={mode => build({ needs: 'focus', mode })} />}
      {action?.needs === 'app' && <Select label="App" pick="Pick an app…" options={appOptions(apps, installed)} onChange={packageName => build({ needs: 'app', packageName })} />}
      <p class="muted small mono" data-then-address>
        {address}
      </p>
    </>
  );
}
