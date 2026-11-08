/**
 * Focus modes in the layout editor (README R81): make, name, order and remove modes, and say what each mode shows in
 * another way. The phone keeps which mode is on; the editor changes only the modes (launcher data key `focus`).
 */
import { useState } from 'preact/hooks';
import {
  isOnMap,
  isIconPackId,
  launcherPaneKind,
  type Config,
  type IconPackId,
  type MapCell,
} from '../../../src/config';
import {
  FOCUS_LIMITS,
  focusOf,
  newMode,
  parseFocus,
  toFocusJson,
  type FocusData,
  type FocusMode,
  type GridChanges,
} from '../../launcher/src/focus';
import {
  InvalidDataError,
  KEYS,
  type DockEntry,
  type IconTile,
  type LauncherData,
  type Tile,
} from '../../launcher/src/model';
import { LAUNCHER_ORIGIN, type AppEntry } from '../../launcher/src/protocol';
import { CONTEXT_CONDITION_KINDS, CONTEXT_LABELS, CONTEXT_LIMITS, WEEKDAYS, WEEKDAY_NAMES, clock, contextText, newContextCondition, parseClock, type ContextCondition, type ContextRule } from '../../launcher/src/rules/context';
import { setLauncherKeys } from './layout';
import { Button, Field, SectionLabel, Segmented } from './ui';

type Edit = (change: (config: Config) => Config | null) => void;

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

/** The cells that a pane can take in a mode: every cell of the map, and the cells next to them. */
function candidateCells(config: Config): MapCell[] {
  const cells = new Map<string, MapCell>();
  for (const pane of config.panes.filter(isOnMap)) {
    for (const cell of [
      pane.at,
      { x: pane.at.x + 1, y: pane.at.y },
      { x: pane.at.x - 1, y: pane.at.y },
      { x: pane.at.x, y: pane.at.y + 1 },
      { x: pane.at.x, y: pane.at.y - 1 },
    ]) {
      cells.set(cellKey(cell), cell);
    }
  }
  return [...cells.values()].sort((a, b) => b.y - a.y || a.x - b.x);
}

/** `mode` without the key `key`: the mode then follows the layout there. */
function without<K extends 'dock' | 'iconPack' | 'colors' | 'pageDots' | 'when'>(
  mode: FocusMode,
  key: K,
): FocusMode {
  const next: { -readonly [P in keyof FocusMode]: FocusMode[P] } = { ...mode };
  delete next[key];
  return next;
}

export function FocusPanel({
  config,
  data,
  apps,
  installed,
  edit,
  notify,
}: {
  config: Config;
  data: LauncherData;
  apps: ReadonlyMap<string, AppEntry>;
  installed: ReadonlyArray<string>;
  edit: Edit;
  notify: (text: string) => void;
}) {
  const focus = readFocus(config);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  if (typeof focus === 'string') {
    return <div class="banner error">The focus modes do not read: {focus}</div>;
  }
  const save = (modes: ReadonlyArray<FocusMode>) => {
    try {
      // The phone reads the modes with the same parser: a mode that does not read never reaches it.
      parseFocus(toFocusJson({ modes }));
    } catch (problem) {
      if (problem instanceof InvalidDataError) {
        notify(problem.message);
        return;
      }
      throw problem;
    }
    edit(current =>
      setLauncherKeys(current, {
        [KEYS.focus]: modes.length === 0 ? null : toFocusJson({ modes }),
      }),
    );
  };
  const selected = focus.modes.find(mode => mode.id === selectedId) ?? null;
  const change = (next: FocusMode) =>
    save(focus.modes.map(mode => (mode.id === next.id ? next : mode)));
  const add = () => {
    if (newName.trim() === '') {
      return;
    }
    const mode = newMode(
      newName,
      focus.modes.map(each => each.id),
    );
    save([...focus.modes, mode]);
    setSelectedId(mode.id);
    setNewName('');
  };
  const move = (step: number) => {
    if (selected === null) {
      return;
    }
    const at = focus.modes.indexOf(selected);
    const to = at + step;
    if (to < 0 || to >= focus.modes.length) {
      return;
    }
    const modes = [...focus.modes];
    modes.splice(at, 1);
    modes.splice(to, 0, selected);
    save(modes);
  };

  return (
    <section class="card focus-card">
      <div class="section-label">Focus modes</div>
      <p class="muted small">
        A mode changes what shows, never what the layout keeps. Pick one on the
        phone in the grid menu, or with a Florb action.
      </p>
      <div class="focus-chips" role="tablist">
        {focus.modes.map(mode => (
          <button
            key={mode.id}
            type="button"
            role="tab"
            class="chip"
            aria-selected={mode.id === selectedId}
            data-tip={`Edit ${mode.name} (id ${mode.id}).`}
            onClick={() =>
              setSelectedId(mode.id === selectedId ? null : mode.id)
            }
          >
            {mode.name}
          </button>
        ))}
      </div>
      {focus.modes.length < FOCUS_LIMITS.modes && (
        <div class="focus-add">
          <Field
            label="New mode"
            tip="The name of the new mode, for example Work or Night."
            value={newName}
            placeholder="Work"
            onCommit={setNewName}
          />
          <Button
            tip="Add a mode with this name. It changes nothing until you set what it shows."
            disabled={newName.trim() === ''}
            onClick={add}
          >
            Add mode
          </Button>
        </div>
      )}
      {selected !== null && (
        <ModeForm
          key={selected.id}
          mode={selected}
          first={focus.modes[0] === selected}
          last={focus.modes[focus.modes.length - 1] === selected}
          config={config}
          data={data}
          apps={apps}
          installed={installed}
          onChange={change}
          onMove={move}
          onRemove={() => {
            save(focus.modes.filter(mode => mode !== selected));
            setSelectedId(null);
          }}
        />
      )}
    </section>
  );
}

function ModeForm({
  mode,
  first,
  last,
  config,
  data,
  apps,
  installed,
  onChange,
  onMove,
  onRemove,
}: {
  mode: FocusMode;
  first: boolean;
  last: boolean;
  config: Config;
  data: LauncherData;
  apps: ReadonlyMap<string, AppEntry>;
  installed: ReadonlyArray<string>;
  onChange: (mode: FocusMode) => void;
  onMove: (step: number) => void;
  onRemove: () => void;
}) {
  const labelOf = (packageName: string) =>
    apps.get(packageName)?.label ?? packageName;
  const tileName = (tile: Tile): string => {
    switch (tile.kind) {
      case 'app':
        return labelOf(tile.packageName);
      case 'folder':
      case 'dynamic':
        return `Folder ${tile.name}`;
      case 'widget':
        return 'Widget';
      case 'glance':
        return 'At a Glance';
      case 'portal':
        return `Portal of ${
          config.panes.find(pane => pane.id === tile.paneId)?.label ??
          tile.paneId
        }`;
      case 'shortcut':
      case 'contact':
      case 'link':
        return tile.label;
    }
  };
  const cells = candidateCells(config);
  const paneAtCell = (cell: MapCell) =>
    config.panes.find(
      pane => pane.at !== null && cellKey(pane.at) === cellKey(cell),
    )?.label;
  const grids = config.panes.filter(pane => launcherPaneKind(pane) === 'grid');
  const packs: ReadonlyArray<IconPackId> = [
    ...new Set<IconPackId>([
      ...(config.settings.iconPack === null ? [] : [config.settings.iconPack]),
      ...Object.keys(config.settings.iconPackSources).filter(isIconPackId),
    ]),
  ];

  const setPane = (paneId: string, value: string) => {
    const panes: Record<string, MapCell | null> = { ...mode.panes };
    if (value === 'layout') {
      delete panes[paneId];
    } else if (value === 'off') {
      panes[paneId] = null;
    } else {
      const [x, y] = value.split(',').map(Number);
      // A cell that another pane takes in this mode goes to this pane: that pane follows the layout again.
      for (const [other, cell] of Object.entries(panes)) {
        if (cell !== null && cell.x === x && cell.y === y) {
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
    const next: Record<string, GridChanges> = {
      ...mode.grids,
      [paneId]: { hide, swap },
    };
    if (hide.length === 0 && Object.keys(swap).length === 0) {
      delete next[paneId];
    }
    onChange({ ...mode, grids: next });
  };
  const tileValue = (paneId: string, itemId: string) => {
    const grid = mode.grids[paneId];
    const swap = grid?.swap[itemId];
    return grid?.hide.includes(itemId) === true
      ? 'hide'
      : swap?.kind === 'app'
      ? swap.packageName
      : 'show';
  };
  const setDock = (dock: ReadonlyArray<DockEntry> | undefined) =>
    onChange(dock === undefined ? without(mode, 'dock') : { ...mode, dock });
  const appOptions = installed.map(packageName => (
    <option key={packageName} value={packageName}>
      {labelOf(packageName)}
    </option>
  ));

  return (
    <div class="panel-body focus-mode">
      <Field
        label="Name"
        tip="The name on the mode chip."
        value={mode.name}
        onCommit={name =>
          name.trim() !== '' &&
          onChange({ ...mode, name: name.slice(0, FOCUS_LIMITS.name) })
        }
      />
      <p
        class="muted small mono"
        data-tip="Florb actions name the mode by this id: florb://action/focus?mode=…"
      >
        id {mode.id}
      </p>
      <div class="button-row">
        <Button
          tip="Move this mode one place up in the list of chips."
          disabled={first}
          onClick={() => onMove(-1)}
        >
          Up
        </Button>
        <Button
          tip="Move this mode one place down in the list of chips."
          disabled={last}
          onClick={() => onMove(1)}
        >
          Down
        </Button>
        <Button
          danger
          tip="Remove this mode. The layout keeps every pane and tile."
          onClick={onRemove}
        >
          Remove mode
        </Button>
      </div>

      <WhenFields rule={mode.when} onChange={when => onChange(when === undefined ? without(mode, 'when') : { ...mode, when })} />

      <SectionLabel>Panes</SectionLabel>
      {config.panes.map(pane => {
        const at = mode.panes[pane.id];
        const value =
          at === undefined ? 'layout' : at === null ? 'off' : cellKey(at);
        return (
          <label
            key={pane.id}
            class="field-row"
            data-tip="Where this pane shows in the mode. A cell of another pane takes that pane off the map. 0, 0 is Home."
          >
            <span class="field-label">{pane.label}</span>
            <select
              value={value}
              onChange={event => setPane(pane.id, event.currentTarget.value)}
            >
              <option value="layout">
                As in the layout{' '}
                {pane.at === null
                  ? '(off the map)'
                  : `(${pane.at.x}, ${pane.at.y})`}
              </option>
              <option value="off">Off the map</option>
              {cells.map(cell => (
                <option key={cellKey(cell)} value={cellKey(cell)}>
                  {cell.x === 0 && cell.y === 0 ? 'Home: ' : ''}
                  {cell.x}, {cell.y}
                  {paneAtCell(cell) === undefined
                    ? ''
                    : ` (now ${paneAtCell(cell)})`}
                </option>
              ))}
            </select>
          </label>
        );
      })}

      <SectionLabel>Tiles</SectionLabel>
      {grids.map(grid => {
        const items = data.panes[grid.id]?.items ?? [];
        return (
          <div key={grid.id} class="focus-grid" data-pane={grid.id}>
            <p class="muted small">{grid.label}</p>
            {items.length === 0 && <p class="muted small">No tiles.</p>}
            {items.map(item => (
              <label
                key={item.id}
                class="field-row"
                data-tip="Hide the tile in this mode, or show an app in its place. Only a tile of one cell swaps."
              >
                <span class="field-label">{tileName(item.tile)}</span>
                <select
                  value={tileValue(grid.id, item.id)}
                  data-item={item.id}
                  onChange={event =>
                    setTile(grid.id, item.id, event.currentTarget.value)
                  }
                >
                  <option value="show">Show</option>
                  <option value="hide">Hide</option>
                  {item.w === 1 && item.h === 1 && (
                    <optgroup label="Show instead">{appOptions}</optgroup>
                  )}
                </select>
              </label>
            ))}
          </div>
        );
      })}

      <SectionLabel>Dock</SectionLabel>
      <Segmented
        label="Dock"
        value={mode.dock === undefined ? 'layout' : 'own'}
        options={[
          {
            value: 'layout',
            text: 'As in the layout',
            tip: 'The dock of the layout.',
          },
          {
            value: 'own',
            text: 'Own dock',
            tip: 'A dock of its own in this mode. It starts as a copy of the layout dock.',
          },
        ]}
        onChange={value =>
          setDock(value === 'layout' ? undefined : mode.dock ?? data.dock)
        }
      />
      {mode.dock?.map(entry => (
        <div key={entry.id} class="field-row">
          <span class="field-label">{tileName(entry.tile)}</span>
          <Button
            tip="Take this app out of the mode's dock."
            onClick={() =>
              setDock(mode.dock?.filter(other => other.id !== entry.id))
            }
          >
            Remove
          </Button>
        </div>
      ))}
      {mode.dock !== undefined && (
        <label class="field-row">
          <span class="field-label">Add to the dock</span>
          <select
            value=""
            onChange={event =>
              setDock([
                ...(mode.dock ?? []),
                {
                  id: `dock-${Date.now().toString(36)}`,
                  tile: { kind: 'app', packageName: event.currentTarget.value },
                },
              ])
            }
          >
            <option value="">Pick an app…</option>
            {appOptions}
          </select>
        </label>
      )}

      <SectionLabel>Hidden apps</SectionLabel>
      <p class="muted small">
        The app list and search do not show these apps in this mode. The app
        list offers to show them for 5 minutes.
      </p>
      <div class="focus-chips">
        {mode.hideApps.map(packageName => (
          <button
            key={packageName}
            type="button"
            class="chip"
            data-tip="Show this app again in this mode."
            onClick={() =>
              onChange({
                ...mode,
                hideApps: mode.hideApps.filter(other => other !== packageName),
              })
            }
          >
            {labelOf(packageName)} ✕
          </button>
        ))}
      </div>
      <label class="field-row">
        <span class="field-label">Hide an app</span>
        <select
          value=""
          data-hide-app
          onChange={event =>
            onChange({
              ...mode,
              hideApps: [...mode.hideApps, event.currentTarget.value],
            })
          }
        >
          <option value="">Pick an app…</option>
          {installed
            .filter(packageName => !mode.hideApps.includes(packageName))
            .map(packageName => (
              <option key={packageName} value={packageName}>
                {labelOf(packageName)}
              </option>
            ))}
        </select>
      </label>

      <SectionLabel>Look</SectionLabel>
      <label class="field-row" data-tip="The icon pack in this mode.">
        <span class="field-label">Icon pack</span>
        <select
          value={
            mode.iconPack === undefined
              ? 'layout'
              : mode.iconPack === null
              ? 'own'
              : mode.iconPack
          }
          onChange={event => {
            const value = event.currentTarget.value;
            const pack = packs.find(each => each === value);
            onChange(
              value === 'layout'
                ? without(mode, 'iconPack')
                : { ...mode, iconPack: pack ?? null },
            );
          }}
        >
          <option value="layout">As in the layout</option>
          <option value="own">The apps' own icons</option>
          {packs.map(pack => (
            <option key={pack} value={pack}>
              {pack}
            </option>
          ))}
        </select>
      </label>
      <Segmented
        label="Colours"
        value={mode.colors ?? 'layout'}
        options={[
          {
            value: 'layout',
            text: 'As in the layout',
            tip: 'The colours of the grid settings.',
          },
          {
            value: 'fixed',
            text: 'Florb',
            tip: "Florb's own colours in this mode.",
          },
          {
            value: 'wallpaper',
            text: 'Wallpaper',
            tip: "The wallpaper's colours in this mode.",
          },
        ]}
        onChange={value =>
          onChange(
            value === 'layout'
              ? without(mode, 'colors')
              : { ...mode, colors: value },
          )
        }
      />
      <Segmented
        label="Page dots"
        value={
          mode.pageDots === undefined
            ? 'layout'
            : mode.pageDots.shown
            ? 'shown'
            : 'hidden'
        }
        options={[
          {
            value: 'layout',
            text: 'As in the layout',
            tip: 'The page dots of the layout.',
          },
          { value: 'shown', text: 'Show', tip: 'Page dots in this mode.' },
          { value: 'hidden', text: 'Hide', tip: 'No page dots in this mode.' },
        ]}
        onChange={value =>
          onChange(
            value === 'layout'
              ? without(mode, 'pageDots')
              : {
                  ...mode,
                  pageDots: {
                    ...config.settings.pageDots,
                    shown: value === 'shown',
                  },
                },
          )
        }
      />
    </div>
  );
}

/** "Turn on when": the context rule of a mode (README R82). The phone tests it; the first mode that matches wins. */
function WhenFields({ rule, onChange }: { rule: ContextRule | undefined; onChange: (rule: ContextRule | undefined) => void }) {
  const setCondition = (index: number, condition: ContextCondition) => rule !== undefined && onChange({ ...rule, conditions: rule.conditions.map((each, at) => (at === index ? condition : each)) });
  const remove = (index: number) => {
    if (rule === undefined) {
      return;
    }
    const conditions = rule.conditions.filter((_, at) => at !== index);
    onChange(conditions.length === 0 ? undefined : { ...rule, conditions });
  };
  return (
    <>
      <SectionLabel>Turn on when</SectionLabel>
      <p class="muted small">
        The phone tests the rule, and the first mode in the list whose rule matches is on. A mode that you pick on the phone holds until the rules pick another mode. Wi-Fi and Bluetooth names are what you type here; the phone reads its own networks and keeps them.
      </p>
      <Segmented
        label="Rule"
        value={rule === undefined ? 'none' : rule.match}
        options={[
          { value: 'none', text: 'By hand only', tip: 'No rule: the mode is on only when someone picks it.' },
          { value: 'all', text: 'All of', tip: 'On while every condition matches.' },
          { value: 'any', text: 'Any of', tip: 'On while one condition matches.' },
        ]}
        onChange={value => onChange(value === 'none' ? undefined : { match: value, conditions: rule?.conditions ?? [newContextCondition('time')] })}
      />
      {rule?.conditions.map((condition, index) => (
        <div key={index} class="focus-condition" data-kind={condition.kind}>
          <div class="field-row">
            <span class="field-label">{contextText(condition)}</span>
            <Button tip="Remove this condition." onClick={() => remove(index)}>
              Remove
            </Button>
          </div>
          {condition.kind === 'time' && (
            <>
              <Field label="From" tip="Start, HH:MM in 24 hours." value={clock(condition.from)} mono onCommit={text => { const from = parseClock(text); if (from !== null) setCondition(index, { ...condition, from }); }} />
              <Field label="To" tip="End, HH:MM in 24 hours. An end before the start runs past midnight. The same time as the start is the whole day." value={clock(condition.to)} mono onCommit={text => { const to = parseClock(text); if (to !== null) setCondition(index, { ...condition, to }); }} />
              <div class="seg focus-days" role="group" aria-label="Days">
                {WEEKDAYS.map(day => (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={condition.days.includes(day)}
                    data-tip="The days on which the window starts."
                    onClick={() => {
                      const days = condition.days.includes(day) ? condition.days.filter(each => each !== day) : [...condition.days, day].sort();
                      if (days.length > 0) setCondition(index, { ...condition, days });
                    }}
                  >
                    {WEEKDAY_NAMES[day]}
                  </button>
                ))}
              </div>
            </>
          )}
          {condition.kind === 'wifi' && <Field label="Network name" tip="The Wi-Fi name (SSID), in any case." value={condition.ssid} onCommit={ssid => ssid.trim() !== '' && setCondition(index, { ...condition, ssid: ssid.slice(0, CONTEXT_LIMITS.name) })} />}
          {condition.kind === 'bluetooth' && <Field label="Device name" tip="The name of the Bluetooth device as the phone shows it, in any case." value={condition.name} onCommit={name => name.trim() !== '' && setCondition(index, { ...condition, name: name.slice(0, CONTEXT_LIMITS.name) })} />}
        </div>
      ))}
      {rule !== undefined && rule.conditions.length < CONTEXT_LIMITS.conditions && (
        <div class="button-row">
          {CONTEXT_CONDITION_KINDS.map(kind => (
            <Button key={kind} tip={`Add a condition: ${CONTEXT_LABELS[kind]}.`} onClick={() => onChange({ ...rule, conditions: [...rule.conditions, newContextCondition(kind)] })}>
              + {CONTEXT_LABELS[kind]}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
