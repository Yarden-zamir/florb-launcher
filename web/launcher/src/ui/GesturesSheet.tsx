import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { MINI_PANE_SIZES, SIMPLE_ACTIONS, TRIGGER_LABELS, actionLabel, type Action, type GlobalTrigger, type ItemTrigger, type NameLookup, type SimpleActionKind } from '../actions';
import { press } from '../press';
import { MINI_PANE_SIZE, type AppEntry, type MapPane, type PaneRef, type Shortcut } from '../protocol';
import { byLabel, searchApps } from '../search';
import { call } from '../store';
import { Icon } from './Icon';
import { parseShortcuts } from './Menu';
import { Sheet } from './Sheet';

type Trigger = ItemTrigger | GlobalTrigger;

export type PickerSources = {
  readonly apps: ReadonlyArray<AppEntry>;
  readonly panes: ReadonlyArray<MapPane>;
  /** Panes that this page can open as a mini pane: on the map and off it, without this pane. */
  readonly miniPanes: ReadonlyArray<PaneRef>;
  /** Folders of this grid pane, for "Open a folder". */
  readonly folders: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly names: NameLookup;
};

function tap(run: () => void) {
  return (event: PointerEvent) => press(event, { onTap: run });
}

/**
 * The triggers of one item, or the global ones, each with its action. Tap a trigger to pick another action.
 * `ownBehaviour` names what an unbound trigger does; without it, every trigger has an action.
 */
export function GesturesSheet<T extends Trigger>({
  title,
  triggers,
  bound,
  ownBehaviour,
  sources,
  bottom,
  onChange,
  onClose,
  footer,
}: {
  title: string;
  triggers: ReadonlyArray<T>;
  bound: Readonly<Partial<Record<T, Action>>>;
  ownBehaviour?: Readonly<Record<T, string>>;
  sources: PickerSources;
  bottom: number;
  /** `null`: back to the item's own behaviour. */
  onChange: (trigger: T, action: Action | null) => void;
  onClose: () => void;
  footer?: ComponentChildren;
}) {
  const [editing, setEditing] = useState<T | null>(null);
  if (editing !== null) {
    return (
      <ActionPicker
        title={`${title}: ${TRIGGER_LABELS[editing]}`}
        sources={sources}
        bottom={bottom}
        ownBehaviour={ownBehaviour?.[editing]}
        onPick={action => {
          onChange(editing, action);
          setEditing(null);
        }}
        onClose={() => setEditing(null)}
      />
    );
  }
  return (
    <Sheet title={title} bottom={bottom} onClose={onClose}>
      {triggers.map(trigger => {
        const action = bound[trigger];
        return (
          <div key={trigger} class="row" onPointerDown={tap(() => setEditing(trigger))}>
            <span class="row-label">{TRIGGER_LABELS[trigger]}</span>
            <span class="row-value">{action === undefined ? ownBehaviour?.[trigger] ?? '' : actionLabel(action, sources.names)}</span>
          </div>
        );
      })}
      {footer}
    </Sheet>
  );
}

type Stage =
  | { readonly kind: 'root' }
  | { readonly kind: 'app'; readonly forShortcut: boolean }
  | { readonly kind: 'shortcut'; readonly packageName: string }
  | { readonly kind: 'folder' }
  | { readonly kind: 'pane' }
  | { readonly kind: 'miniPane' }
  | { readonly kind: 'miniSize'; readonly pane: PaneRef };

const KIND_NAMES: Readonly<Record<PaneRef['kind'], string>> = {
  grid: 'App grid',
  drawer: 'App list',
  search: 'Search',
  site: 'Website',
  widget: 'Widget',
  appWidgets: 'Android widgets',
};

const SIMPLE_KINDS = Object.keys(SIMPLE_ACTIONS) as SimpleActionKind[];

/** Picks one action. `ownBehaviour`: offer "the item's own behaviour" first, which picks `null`. */
export function ActionPicker({
  title,
  sources,
  bottom,
  ownBehaviour,
  onPick,
  onClose,
}: {
  title: string;
  sources: PickerSources;
  bottom: number;
  ownBehaviour?: string;
  onPick: (action: Action | null) => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ kind: 'root' });
  const back = () => setStage({ kind: 'root' });
  switch (stage.kind) {
    case 'root':
      return (
        <Sheet title={title} bottom={bottom} onClose={onClose}>
          {ownBehaviour !== undefined && <Choice label={ownBehaviour} onPick={() => onPick(null)} />}
          {/* An own behaviour of the same name (a widget's tap: "Nothing") is not listed twice. */}
          {SIMPLE_KINDS.filter(kind => SIMPLE_ACTIONS[kind] !== ownBehaviour).map(kind => (
            <Choice key={kind} label={SIMPLE_ACTIONS[kind]} onPick={() => onPick({ kind })} />
          ))}
          <Choice label="Open an app…" onPick={() => setStage({ kind: 'app', forShortcut: false })} />
          <Choice label="Open an app shortcut…" onPick={() => setStage({ kind: 'app', forShortcut: true })} />
          {sources.folders.length > 0 && <Choice label="Open a folder…" onPick={() => setStage({ kind: 'folder' })} />}
          {sources.panes.length > 1 && <Choice label="Go to a pane…" onPick={() => setStage({ kind: 'pane' })} />}
          {sources.miniPanes.length > 0 && <Choice label="Open a pane as a mini pane…" onPick={() => setStage({ kind: 'miniPane' })} />}
        </Sheet>
      );
    case 'miniPane':
      return (
        <Sheet title="Open which pane as a mini pane?" bottom={bottom} onClose={back}>
          {sources.miniPanes.map(pane => (
            <div key={pane.id} class="row" role="button" onPointerDown={tap(() => setStage({ kind: 'miniSize', pane }))}>
              <span class="row-label">{pane.label === '' ? KIND_NAMES[pane.kind] : pane.label}</span>
              <span class="row-value">{KIND_NAMES[pane.kind]}</span>
            </div>
          ))}
        </Sheet>
      );
    case 'miniSize':
      return (
        <Sheet title={`Size of ${stage.pane.label === '' ? KIND_NAMES[stage.pane.kind] : stage.pane.label}`} bottom={bottom} onClose={() => setStage({ kind: 'miniPane' })}>
          {MINI_PANE_SIZES.map(size => (
            <div key={size.label} class="row" role="button" onPointerDown={tap(() => onPick({ kind: 'miniPane', paneId: stage.pane.id, width: size.width, height: size.height }))}>
              <span class="row-label">{size.label}</span>
              <span class="row-value">{size.width === MINI_PANE_SIZE.max ? '' : `${size.width} × ${size.height} dp`}</span>
            </div>
          ))}
        </Sheet>
      );
    case 'app':
      return (
        <AppList
          title={stage.forShortcut ? 'Shortcut of which app?' : 'Open which app?'}
          apps={sources.apps}
          bottom={bottom}
          onClose={back}
          onPick={app => (stage.forShortcut ? setStage({ kind: 'shortcut', packageName: app.packageName }) : onPick({ kind: 'app', packageName: app.packageName }))}
        />
      );
    case 'shortcut':
      return <ShortcutList packageName={stage.packageName} label={sources.names.app(stage.packageName)} bottom={bottom} onClose={back} onPick={onPick} />;
    case 'folder':
      return (
        <Sheet title="Open which folder?" bottom={bottom} onClose={back}>
          {sources.folders.map(folder => (
            <Choice key={folder.id} label={folder.name} onPick={() => onPick({ kind: 'folder', itemId: folder.id })} />
          ))}
        </Sheet>
      );
    case 'pane':
      return (
        <Sheet title="Go to which pane?" bottom={bottom} onClose={back}>
          <PaneMap panes={sources.panes} onPick={pane => onPick({ kind: 'pane', x: pane.x, y: pane.y })} />
        </Sheet>
      );
  }
}

function Choice({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <div class="row" role="button" onPointerDown={tap(onPick)}>
      <span class="row-label">{label}</span>
    </div>
  );
}

export function AppList({ title, apps, bottom, onPick, onClose }: { title: string; apps: ReadonlyArray<AppEntry>; bottom: number; onPick: (app: AppEntry) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const sorted = useMemo(() => byLabel(apps), [apps]);
  const shown = searchApps(sorted, query);
  return (
    <Sheet title={title} bottom={bottom} onClose={onClose}>
      <input class="picker-filter" placeholder="Find an app" value={query} onInput={event => setQuery(event.currentTarget.value)} />
      {shown.map(app => (
        <div key={app.packageName} class="row picker-app" role="button" onPointerDown={tap(() => onPick(app))}>
          <Icon app={app} size={32} shape="rounded" />
          <span class="row-label">{app.label}</span>
        </div>
      ))}
    </Sheet>
  );
}

function ShortcutList({ packageName, label, bottom, onPick, onClose }: { packageName: string; label: string; bottom: number; onPick: (action: Action) => void; onClose: () => void }) {
  const [shortcuts, setShortcuts] = useState<ReadonlyArray<Shortcut> | null>(null);
  useEffect(() => {
    let live = true;
    call({ type: 'shortcuts', packageName }).then(value => {
      if (live) {
        setShortcuts(value === null ? [] : parseShortcuts(value));
      }
    });
    return () => {
      live = false;
    };
  }, [packageName]);
  return (
    <Sheet title={`Shortcuts of ${label}`} bottom={bottom} onClose={onClose}>
      {shortcuts !== null && shortcuts.length === 0 && <div class="row-detail">This app has no shortcuts, or Florb is not the default Home app.</div>}
      {(shortcuts ?? []).map(shortcut => (
        <Choice
          key={shortcut.id}
          label={shortcut.label}
          onPick={() => onPick({ kind: 'shortcut', packageName, shortcutId: shortcut.id, label: shortcut.label.slice(0, 100) || shortcut.id.slice(0, 100) })}
        />
      ))}
    </Sheet>
  );
}

const CELL = 44;

/** The page map with one button per pane. */
function PaneMap({ panes, onPick }: { panes: ReadonlyArray<MapPane>; onPick: (pane: MapPane) => void }) {
  const minX = Math.min(...panes.map(pane => pane.x));
  const maxY = Math.max(...panes.map(pane => pane.y));
  const width = (Math.max(...panes.map(pane => pane.x)) - minX + 1) * (CELL + 6);
  const height = (maxY - Math.min(...panes.map(pane => pane.y)) + 1) * (CELL + 6);
  return (
    <div class="pane-map" style={{ width: `${width}px`, height: `${height}px` }}>
      {panes.map(pane => (
        <button
          key={pane.id}
          class={`pane-cell ${pane.kind}`}
          style={{ left: `${(pane.x - minX) * (CELL + 6)}px`, top: `${(maxY - pane.y) * (CELL + 6)}px`, width: `${CELL}px`, height: `${CELL}px` }}
          aria-label={`Pane at ${pane.x}, ${pane.y}`}
          onPointerDown={tap(() => onPick(pane))}
        >
          {pane.x === 0 && pane.y === 0 ? '⌂' : pane.kind === 'drawer' ? '☰' : pane.kind === 'grid' ? '▦' : '◎'}
        </button>
      ))}
    </div>
  );
}
