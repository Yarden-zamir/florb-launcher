/**
 * Focus modes in the layout editor (README R81): make, name, order and remove modes, and say what each mode shows in
 * another way. The phone keeps which mode is on; the editor changes only the modes (launcher data key `focus`).
 */
import { useState } from 'preact/hooks';
import { isIconPackId, launcherPaneKind, type Config, type IconPackId, type MapCell } from '../../../src/config';
import { DRAWN_PACKS } from '../../../src/iconPack';
import { FOCUS_LIMITS, focusOf, newMode, parseFocus, toFocusJson, type FocusData, type FocusMode, type GridChanges } from '../../launcher/src/focus';
import { moveInList } from '../../launcher/src/grid';
import { InvalidDataError, KEYS, type DockEntry, type IconTile, type LauncherData } from '../../launcher/src/model';
import { LAUNCHER_ORIGIN } from '../../launcher/src/protocol';
import { AutomationFields } from './AutomationFields';
import { candidateCells, setLauncherKeys, type Edit } from './layout';
import { appLabel, appOptions, paneLabel, tileName, type Apps } from './names';
import { Button, Field, SectionLabel, Segmented, Select } from './ui';
import { WhenFields } from './WhenFields';

/** The modes of `config`, or why they do not read. */
export function readFocus(config: Config): FocusData | string {
  try {
    return focusOf(config.appData[LAUNCHER_ORIGIN] ?? {});
  } catch (problem) {
    if (problem instanceof InvalidDataError) {
      return problem.message;
    }
    throw problem;
  }
}

const cellKey = (cell: MapCell) => `${cell.x},${cell.y}`;

/** `mode` without the key `key`: the mode then follows the layout there. */
function without<K extends 'dock' | 'iconPack' | 'colors' | 'pageDots' | 'when'>(
  mode: FocusMode,
  key: K,
): FocusMode {
  const next: { -readonly [P in keyof FocusMode]: FocusMode[P] } = { ...mode };
  delete next[key];
  return next;
}

export function FocusPanel({ config, data, apps, installed, edit, notify }: { config: Config; data: LauncherData; apps: Apps; installed: ReadonlyArray<string>; edit: Edit; notify: (text: string) => void }) {
  const focus = readFocus(config);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  if (typeof focus === 'string') {
    return <div class="banner error">The focus modes do not read: {focus}</div>;
  }
  const saveFocus = (next: FocusData) => {
    try {
      // The phone reads the modes with the same parser: a mode that does not read never reaches it.
      parseFocus(toFocusJson(next));
    } catch (problem) {
      if (problem instanceof InvalidDataError) {
        notify(problem.message);
        return;
      }
      throw problem;
    }
    edit(current => setLauncherKeys(current, { [KEYS.focus]: next.modes.length === 0 && next.automations.length === 0 ? null : toFocusJson(next) }));
  };
  const save = (modes: ReadonlyArray<FocusMode>) => saveFocus({ ...focus, modes });
  const at = focus.modes.findIndex(mode => mode.id === selectedId);
  const selected = focus.modes[at];
  const add = () => {
    const mode = newMode(newName, focus.modes.map(each => each.id));
    save([...focus.modes, mode]);
    setSelectedId(mode.id);
    setNewName('');
  };

  return (
    <section class="card focus-card">
      <div class="section-label">Focus modes</div>
      <p class="muted small">A mode changes what shows, never what the layout keeps. Pick one on the phone in the grid menu, or with a Florb action.</p>
      <div class="chips" role="tablist">
        {focus.modes.map(mode => (
          <button key={mode.id} type="button" role="tab" class="chip" aria-selected={mode.id === selectedId} data-tip={`Edit ${mode.name} (id ${mode.id}).`} onClick={() => setSelectedId(mode.id === selectedId ? null : mode.id)}>
            {mode.name}
          </button>
        ))}
      </div>
      {focus.modes.length < FOCUS_LIMITS.modes && (
        <div class="focus-add">
          <Field label="New mode" tip="The name of the new mode, for example Work or Night." value={newName} placeholder="Work" onCommit={setNewName} />
          <Button tip="Add a mode with this name. It changes nothing until you set what it shows." disabled={newName.trim() === ''} onClick={add}>
            Add mode
          </Button>
        </div>
      )}
      {selected !== undefined && (
        <>
          <ModeForm key={selected.id} mode={selected} config={config} data={data} apps={apps} installed={installed} onChange={next => save(focus.modes.map(mode => (mode.id === next.id ? next : mode)))} />
          <div class="button-row">
            <Button tip="Move this mode one place up in the list of chips." disabled={at === 0} onClick={() => save(moveInList(focus.modes, at, at - 1))}>
              Up
            </Button>
            <Button tip="Move this mode one place down in the list of chips." disabled={at === focus.modes.length - 1} onClick={() => save(moveInList(focus.modes, at, at + 1))}>
              Down
            </Button>
            <Button
              danger
              tip="Remove this mode. The layout keeps every pane and tile."
              onClick={() => {
                save(focus.modes.filter(mode => mode !== selected));
                setSelectedId(null);
              }}
            >
              Remove mode
            </Button>
          </div>
        </>
      )}
      <AutomationFields focus={focus} config={config} data={data} apps={apps} installed={installed} onChange={automations => saveFocus({ ...focus, automations })} />
    </section>
  );
}

function ModeForm({ mode, config, data, apps, installed, onChange }: { mode: FocusMode; config: Config; data: LauncherData; apps: Apps; installed: ReadonlyArray<string>; onChange: (mode: FocusMode) => void }) {
  const cells = candidateCells(config).map(cell => {
    const pane = config.panes.find(candidate => candidate.at !== null && cellKey(candidate.at) === cellKey(cell));
    return [cellKey(cell), `${cellKey(cell) === '0,0' ? 'Home: ' : ''}${cell.x}, ${cell.y}${pane === undefined ? '' : ` (now ${paneLabel(pane)})`}`] as const;
  });
  const { iconPack, iconPackSources } = config.settings;
  const packs = new Set<IconPackId>([...(iconPack === null ? [] : [iconPack]), ...Object.keys(iconPackSources).filter(isIconPackId), ...DRAWN_PACKS.map(pack => pack.id)]);
  const options = appOptions(apps, installed);
  /** Sets `key`, or takes it out with undefined: the mode then follows the layout there. */
  const set = <K extends 'dock' | 'iconPack' | 'colors' | 'pageDots' | 'when'>(key: K, value: FocusMode[K] | undefined) => onChange(value === undefined ? without(mode, key) : { ...mode, [key]: value });
  const setDock = (dock: ReadonlyArray<DockEntry> | undefined) => set('dock', dock);

  const setPane = (paneId: string, value: string) => {
    const panes: Record<string, MapCell | null> = { ...mode.panes };
    delete panes[paneId];
    if (value === 'off') {
      panes[paneId] = null;
    } else if (value !== 'layout') {
      const [x, y] = value.split(',').map(Number);
      // A cell that another pane takes in this mode goes to this pane: that pane follows the layout again.
      for (const [other, cell] of Object.entries(panes)) {
        if (cell !== null && cellKey(cell) === value) {
          delete panes[other];
        }
      }
      panes[paneId] = { x, y };
    }
    onChange({ ...mode, panes });
  };
  const setTile = (paneId: string, itemId: string, value: string) => {
    const grid = mode.grids[paneId] ?? { hide: [], swap: {} };
    const swap: Record<string, IconTile> = { ...grid.swap };
    delete swap[itemId];
    const hide = grid.hide.filter(id => id !== itemId);
    if (value === 'hide') {
      hide.push(itemId);
    } else if (value !== 'show') {
      swap[itemId] = { kind: 'app', packageName: value };
    }
    const grids: Record<string, GridChanges> = { ...mode.grids, [paneId]: { ...grid, hide, swap } };
    if (hide.length === 0 && Object.keys(swap).length === 0) {
      delete grids[paneId];
    }
    onChange({ ...mode, grids });
  };
  const tileValue = (paneId: string, itemId: string) => {
    const grid = mode.grids[paneId];
    const swap = grid?.swap[itemId];
    return grid?.hide.includes(itemId) === true ? 'hide' : swap?.kind === 'app' ? swap.packageName : 'show';
  };

  return (
    <div class="panel-body focus-mode">
      <Field label="Name" tip="The name on the mode chip." value={mode.name} onCommit={name => name.trim() !== '' && onChange({ ...mode, name: name.slice(0, FOCUS_LIMITS.name) })} />
      <p class="muted small mono" data-tip="Florb actions name the mode by this id: florb://action/focus?mode=…">
        id {mode.id}
      </p>

      <WhenFields rule={mode.when} onChange={when => set('when', when)} />

      <SectionLabel>Panes</SectionLabel>
      {config.panes.map(pane => {
        const at = mode.panes[pane.id];
        return (
          <Select
            key={pane.id}
            label={paneLabel(pane)}
            tip="Where this pane shows in the mode. A cell of another pane takes that pane off the map. 0, 0 is Home."
            value={at === undefined ? 'layout' : at === null ? 'off' : cellKey(at)}
            options={[['layout', `As in the layout (${pane.at === null ? 'off the map' : `${pane.at.x}, ${pane.at.y}`})`], ['off', 'Off the map'], ...cells]}
            onChange={value => setPane(pane.id, value)}
          />
        );
      })}

      <SectionLabel>Tiles</SectionLabel>
      {config.panes
        .filter(pane => launcherPaneKind(pane) === 'grid')
        .map(pane => {
          const items = data.panes[pane.id]?.items ?? [];
          return (
            <div key={pane.id} class="panel-body">
              <p class="muted small">
                {paneLabel(pane)}
                {items.length === 0 && ': no tiles'}
              </p>
              {items.map(item => (
                <Select
                  key={item.id}
                  label={tileName(item.tile, apps, config.panes)}
                  tip="Hide the tile in this mode, or show an app in its place. Only a tile of one cell swaps."
                  value={tileValue(pane.id, item.id)}
                  options={[['show', 'Show'], ['hide', 'Hide']]}
                  onChange={value => setTile(pane.id, item.id, value)}
                >
                  {item.w === 1 && item.h === 1 && (
                    <optgroup label="Show instead">
                      {options.map(([name, text]) => (
                        <option key={name} value={name}>
                          {text}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              ))}
            </div>
          );
        })}

      <SectionLabel>Dock</SectionLabel>
      <Segmented
        label="Dock"
        value={mode.dock === undefined ? 'layout' : 'own'}
        options={[
          { value: 'layout', text: 'As in the layout', tip: 'The dock of the layout.' },
          { value: 'own', text: 'Own dock', tip: 'A dock of its own in this mode. It starts as a copy of the layout dock.' },
        ]}
        onChange={value => setDock(value === 'layout' ? undefined : mode.dock ?? data.dock)}
      />
      {mode.dock?.map(entry => (
        <div key={entry.id} class="item-head">
          <span class="field-label">{tileName(entry.tile, apps, config.panes)}</span>
          <Button tip="Take this app out of the mode's dock." onClick={() => setDock(mode.dock?.filter(other => other.id !== entry.id))}>
            Remove
          </Button>
        </div>
      ))}
      {mode.dock !== undefined && (
        <Select label="Add to the dock" pick="Pick an app…" options={options} onChange={packageName => setDock([...(mode.dock ?? []), { id: `dock-${Date.now().toString(36)}`, tile: { kind: 'app', packageName } }])} />
      )}

      <SectionLabel>Hidden apps</SectionLabel>
      <p class="muted small">The app list and search do not show these apps in this mode. The app list offers to show them for 5 minutes.</p>
      <div class="chips">
        {mode.hideApps.map(packageName => (
          <button key={packageName} type="button" class="chip" data-tip="Show this app again in this mode." onClick={() => onChange({ ...mode, hideApps: mode.hideApps.filter(other => other !== packageName) })}>
            {appLabel(apps, packageName)} ✕
          </button>
        ))}
      </div>
      <Select label="Hide an app" pick="Pick an app…" options={options.filter(([name]) => !mode.hideApps.includes(name))} onChange={packageName => onChange({ ...mode, hideApps: [...mode.hideApps, packageName] })} />

      <SectionLabel>Look</SectionLabel>
      <Select
        label="Icon pack"
        tip="The icon pack in this mode."
        value={mode.iconPack === undefined ? 'layout' : mode.iconPack ?? 'own'}
        options={[['layout', 'As in the layout'], ['own', "The apps' own icons"], ...[...packs].map(pack => [pack, DRAWN_PACKS.find(drawn => drawn.id === pack)?.name ?? pack] as const)]}
        onChange={value => set('iconPack', value === 'layout' ? undefined : [...packs].find(pack => pack === value) ?? null)}
      />
      <Segmented
        label="Colours"
        value={mode.colors ?? 'layout'}
        options={[
          { value: 'layout', text: 'As in the layout', tip: 'The colours of the grid settings.' },
          { value: 'fixed', text: 'Florb', tip: "Florb's own colours in this mode." },
          { value: 'wallpaper', text: 'Wallpaper', tip: "The wallpaper's colours in this mode." },
        ]}
        onChange={value => set('colors', value === 'layout' ? undefined : value)}
      />
      <Segmented
        label="Page dots"
        value={mode.pageDots === undefined ? 'layout' : mode.pageDots.shown ? 'shown' : 'hidden'}
        options={[
          { value: 'layout', text: 'As in the layout', tip: 'The page dots of the layout.' },
          { value: 'shown', text: 'Show', tip: 'Page dots in this mode.' },
          { value: 'hidden', text: 'Hide', tip: 'No page dots in this mode.' },
        ]}
        onChange={value => set('pageDots', value === 'layout' ? undefined : { ...config.settings.pageDots, shown: value === 'shown' })}
      />
    </div>
  );
}
