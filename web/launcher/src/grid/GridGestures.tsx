import { GLOBAL_TRIGGERS, ITEM_TRIGGERS, withGesture, type ItemGestures, type ItemTrigger } from '../actions';
import { appName, paneName, tileName } from '../data';
import type { Layout } from '../drop';
import { KEYS, isFolder, toJson, type DockEntry, type GridItem, type LauncherData, type TileKind } from '../model';
import { onTap } from '../press';
import type { AppEntry, LauncherState } from '../protocol';
import { setData } from '../store';
import { GesturesSheet, type PickerSources } from '../ui/GesturesSheet';
import { findRef, withRef, type TileRef } from './gridMenus';

const APP: Record<ItemTrigger, string> = { tap: 'Open the app', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' };
/** What a tile does on a trigger without a gesture. */
const OWN_BEHAVIOUR: Record<TileKind, Record<ItemTrigger, string>> = {
  app: APP,
  folder: { ...APP, tap: 'Open the folder' },
  dynamic: { ...APP, tap: 'Open the folder' },
  widget: { ...APP, tap: 'Nothing' },
  portal: { tap: 'The pane takes it', longPress: 'Menu', swipeUp: 'The pane takes it', swipeDown: 'The pane takes it' },
  shortcut: { ...APP, tap: 'Start the shortcut' },
  contact: { ...APP, tap: 'Open the contact' },
  link: { ...APP, tap: 'Open the link' },
  glance: { ...APP, tap: 'Open the part under the finger' },
  unknown: { ...APP, tap: 'Nothing' },
};

/** The tile with new gestures; no `gestures` key when none are left. */
function withGestures<T extends GridItem | DockEntry>(entry: T, gestures: ItemGestures | undefined): T {
  const next: { -readonly [K in keyof T]: T[K] } = { ...entry };
  delete next.gestures;
  return gestures === undefined ? next : { ...next, gestures };
}

/** The gestures of one tile (`of`), or of the page with the tiles that have their own (README R27). */
export function GridGestures({
  of,
  state,
  data,
  layout,
  apps,
  save,
  onOpen,
  onClose,
}: {
  of: TileRef | null;
  state: LauncherState;
  data: LauncherData;
  layout: Layout;
  apps: ReadonlyMap<string, AppEntry>;
  save: (next: Layout) => void;
  onOpen: (of: TileRef) => void;
  onClose: () => void;
}) {
  const folders = layout.items.flatMap(item => (isFolder(item.tile) ? [{ id: item.id, name: item.tile.name }] : []));
  const sources: PickerSources = {
    apps: state.apps,
    panes: state.panes,
    miniPanes: [...state.panes, ...state.offMap].filter(pane => pane.id !== state.paneId),
    folders,
    names: { app: packageName => appName(apps, packageName), folder: itemId => folders.find(folder => folder.id === itemId)?.name ?? null, pane: paneId => paneName(state, paneId) },
  };
  const set = (ref: TileRef, gestures: ItemGestures | undefined) => save(withRef(layout, ref, entry => withGestures(entry, gestures)));

  if (of === null) {
    /** Tiles with gestures of their own, to find and reset them (a long press can hide the menu). */
    const customised: ReadonlyArray<{ readonly ref: TileRef; readonly name: string }> = [
      ...layout.items.filter(item => item.gestures !== undefined).map(item => ({ ref: { kind: 'item' as const, itemId: item.id }, name: tileName(item.tile, state, apps) })),
      ...layout.dock.filter(entry => entry.gestures !== undefined).map(entry => ({ ref: { kind: 'dock' as const, entryId: entry.id }, name: `${tileName(entry.tile, state, apps)} (dock)` })),
    ];
    return (
      <GesturesSheet
        title="Gestures"
        triggers={GLOBAL_TRIGGERS}
        bound={data.gestures}
        sources={sources}
        onClose={onClose}
        onChange={(trigger, action) => setData({ [KEYS.gestures]: toJson({ ...data.gestures, [trigger]: action ?? { kind: 'none' } }) })}
        footer={
          <>
            <div class="row-detail">Swipes count where the map has no pane in that direction. Items with their own gestures:</div>
            {customised.length === 0 && <div class="row-detail">None.</div>}
            {customised.map(({ ref, name }) => (
              <div key={JSON.stringify(ref)} class="row">
                <span class="row-label" dir="auto">
                  {name}
                </span>
                <button class="row-button" aria-label={`Edit ${name}`} onPointerDown={onTap(() => onOpen(ref))}>
                  Edit
                </button>
                <button class="row-button" aria-label={`Reset ${name}`} onPointerDown={onTap(() => set(ref, undefined))}>
                  Reset
                </button>
              </div>
            ))}
          </>
        }
      />
    );
  }
  const entry = findRef(layout, of);
  if (entry === undefined) {
    return null;
  }
  const name = isFolder(entry.tile) ? entry.tile.name : tileName(entry.tile, state, apps);
  return (
    <GesturesSheet
      title={`Gestures of ${name}`}
      triggers={ITEM_TRIGGERS}
      bound={entry.gestures ?? {}}
      ownBehaviour={OWN_BEHAVIOUR[entry.tile.kind]}
      sources={sources}
      onClose={onClose}
      onChange={(trigger, action) => set(of, withGesture(entry.gestures, trigger, action))}
    />
  );
}
