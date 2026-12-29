import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { MINI_PANE_SIZES, SIMPLE_ACTIONS, TRIGGER_LABELS, actionLabel, type Action, type GlobalTrigger, type ItemTrigger, type NameLookup, type SimpleActionKind } from '../actions';
import { onTap } from '../press';
import { MINI_PANE_SIZE, PANE_KIND_NAMES, type AppEntry, type MapPane, type PaneRef, type Shortcut } from '../protocol';
import { call } from '../store';
import { parseShortcuts } from './Menu';
import { AppList } from './AppList';
import { RowButton, Sheet } from './Sheet';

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
  onChange,
  onClose,
  footer,
}: {
  title: string;
  triggers: ReadonlyArray<T>;
  bound: Readonly<Partial<Record<T, Action>>>;
  ownBehaviour?: Readonly<Record<T, string>>;
  sources: PickerSources;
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
    <Sheet title={title} onClose={onClose}>
      {triggers.map(trigger => {
        const action = bound[trigger];
        return (
          <RowButton key={trigger} label={TRIGGER_LABELS[trigger]} detail={action === undefined ? ownBehaviour?.[trigger] ?? '' : actionLabel(action, sources.names)} onPress={() => setEditing(trigger)} />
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

const nameOf = (pane: PaneRef) => (pane.label === '' ? PANE_KIND_NAMES[pane.kind] : pane.label);

const SIMPLE_KINDS = Object.keys(SIMPLE_ACTIONS) as SimpleActionKind[];

/** Picks one action. `ownBehaviour`: offer "the item's own behaviour" first, which picks `null`. */
export function ActionPicker({
  title,
  sources,
  ownBehaviour,
  onPick,
  onClose,
}: {
  title: string;
  sources: PickerSources;
  ownBehaviour?: string;
  onPick: (action: Action | null) => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ kind: 'root' });
  const back = () => setStage({ kind: 'root' });
  switch (stage.kind) {
    case 'root':
      return (
        <Sheet title={title} onClose={onClose}>
          {ownBehaviour !== undefined && <RowButton label={ownBehaviour} onPress={() => onPick(null)} />}
          {/* An own behaviour of the same name (a widget's tap: "Nothing") is not listed twice. */}
          {SIMPLE_KINDS.filter(kind => SIMPLE_ACTIONS[kind] !== ownBehaviour).map(kind => (
            <RowButton key={kind} label={SIMPLE_ACTIONS[kind]} onPress={() => onPick({ kind })} />
          ))}
          <RowButton label="Open an app…" onPress={() => setStage({ kind: 'app', forShortcut: false })} />
          <RowButton label="Open an app shortcut…" onPress={() => setStage({ kind: 'app', forShortcut: true })} />
          {sources.folders.length > 0 && <RowButton label="Open a folder…" onPress={() => setStage({ kind: 'folder' })} />}
          {sources.panes.length > 1 && <RowButton label="Go to a pane…" onPress={() => setStage({ kind: 'pane' })} />}
          {sources.miniPanes.length > 0 && <RowButton label="Open a pane as a mini pane…" onPress={() => setStage({ kind: 'miniPane' })} />}
        </Sheet>
      );
    case 'miniPane':
      return (
        <Sheet title="Open which pane as a mini pane?" onClose={back}>
          {sources.miniPanes.map(pane => (
            <RowButton key={pane.id} label={nameOf(pane)} detail={PANE_KIND_NAMES[pane.kind]} onPress={() => setStage({ kind: 'miniSize', pane })} />
          ))}
        </Sheet>
      );
    case 'miniSize':
      return (
        <Sheet title={`Size of ${nameOf(stage.pane)}`} onClose={() => setStage({ kind: 'miniPane' })}>
          {MINI_PANE_SIZES.map(size => (
            <RowButton
              key={size.label}
              label={size.label}
              detail={size.width === MINI_PANE_SIZE.max ? '' : `${size.width} × ${size.height} dp`}
              onPress={() => onPick({ kind: 'miniPane', paneId: stage.pane.id, width: size.width, height: size.height })}
            />
          ))}
        </Sheet>
      );
    case 'app':
      return (
        <AppList
          title={stage.forShortcut ? 'Shortcut of which app?' : 'Open which app?'}
          apps={sources.apps}
         
          onClose={back}
          onPick={app => (stage.forShortcut ? setStage({ kind: 'shortcut', packageName: app.packageName }) : onPick({ kind: 'app', packageName: app.packageName }))}
        />
      );
    case 'shortcut':
      return <ShortcutList packageName={stage.packageName} label={sources.names.app(stage.packageName)} onClose={back} onPick={onPick} />;
    case 'folder':
      return (
        <Sheet title="Open which folder?" onClose={back}>
          {sources.folders.map(folder => (
            <RowButton key={folder.id} label={folder.name} onPress={() => onPick({ kind: 'folder', itemId: folder.id })} />
          ))}
        </Sheet>
      );
    case 'pane':
      return (
        <Sheet title="Go to which pane?" onClose={back}>
          <PaneMap panes={sources.panes} onPick={pane => onPick({ kind: 'pane', paneId: pane.id })} />
        </Sheet>
      );
  }
}

function ShortcutList({ packageName, label, onPick, onClose }: { packageName: string; label: string; onPick: (action: Action) => void; onClose: () => void }) {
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
    <Sheet title={`Shortcuts of ${label}`} onClose={onClose}>
      {shortcuts !== null && shortcuts.length === 0 && <div class="row-detail">This app has no shortcuts, or Florb is not the default Home app.</div>}
      {(shortcuts ?? []).map(shortcut => (
        <RowButton
          key={shortcut.id}
          label={shortcut.label}
          onPress={() => onPick({ kind: 'shortcut', packageName, shortcutId: shortcut.id, label: shortcut.label.slice(0, 100) || shortcut.id.slice(0, 100) })}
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
          aria-label={`${nameOf(pane)} at ${pane.x}, ${pane.y}`}
          onPointerDown={onTap(() => onPick(pane))}
        >
          {pane.x === 0 && pane.y === 0 ? '⌂' : pane.kind === 'drawer' ? '☰' : pane.kind === 'grid' ? '▦' : '◎'}
        </button>
      ))}
    </div>
  );
}
