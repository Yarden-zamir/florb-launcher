/**
 * Florb actions (README R60): every action with its `florb://` link, Copy and Test (Settings > Florb actions), or the
 * picker of Android's "create shortcut" flow (`picker`). An action that needs a pane, a size or a folder asks for it
 * in its row first.
 */
import { useState } from 'preact/hooks';
import { FLORB_ACTIONS, MINI_SIZES, aliasComponent, florbUri, type ActionTarget, type FlorbActionKind } from '../florbActions';
import { focusOf } from '../focus';
import type { LauncherData } from '../model';
import type { LauncherState, MiniSizeName } from '../protocol';
import { call, notify } from '../store';
import { Chips } from './parts';

export function ActionList({ state, data, picker }: { state: LauncherState; data: LauncherData; picker: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div class="fsheet-body">
      <h2>{picker ? 'Make a Florb shortcut' : 'Florb actions'}</h2>
      <p class="fsheet-note">
        {picker
          ? 'Pick what the shortcut does.'
          : 'Other apps run these: paste a link where an app opens links, or pick a “Florb: …” activity in apps like FNG or Nova.'}
      </p>
      <div class="fsheet-list">
        {FLORB_ACTIONS.map(action => (
          <ActionRow key={action.kind} action={action} state={state} data={data} picker={picker} open={open === action.kind} onOpen={() => setOpen(open === action.kind ? null : action.kind)} />
        ))}
      </div>
    </div>
  );
}

/** The target and the name of an action, once its row has what it needs. */
function useTarget(action: FlorbActionKind, state: LauncherState, data: LauncherData) {
  const [paneId, setPaneId] = useState<string | null>(null);
  const [size, setSize] = useState<MiniSizeName>('medium');
  const [folder, setFolder] = useState<string | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const label = (id: string) => [...state.panes, ...state.offMap].find(pane => pane.id === id)?.label ?? id;
  let target: ActionTarget | null = null;
  let name = action.label;
  if (action.needs === 'none') {
    target = { needs: 'none' };
  } else if (action.needs === 'pane' && paneId !== null) {
    const pane = state.panes.find(other => other.id === paneId);
    target = pane === undefined ? null : { needs: 'pane', x: pane.x, y: pane.y };
    name = `Go to ${label(paneId)}`;
  } else if (action.needs === 'miniPane' && paneId !== null) {
    target = { needs: 'miniPane', paneId, size };
    name = `Open ${label(paneId)}`;
  } else if (action.needs === 'folder' && paneId !== null && folder !== null) {
    const item = data.panes[paneId]?.items.find(entry => entry.id === folder);
    target = { needs: 'folder', paneId, itemId: folder };
    name = item?.tile.kind === 'folder' ? item.tile.name : 'Folder';
  } else if (action.needs === 'focus' && mode !== null) {
    target = { needs: 'focus', mode };
    name = focusOf(state.data).modes.find(each => each.id === mode)?.name ?? 'Focus mode';
  }
  return { target, name, paneId, setPaneId, size, setSize, folder, setFolder, mode, setMode };
}

function ActionRow({ action, state, data, picker, open, onOpen }: { action: FlorbActionKind; state: LauncherState; data: LauncherData; picker: boolean; open: boolean; onOpen: () => void }) {
  const { target, name, paneId, setPaneId, size, setSize, folder, setFolder, mode, setMode } = useTarget(action, state, data);
  const uri = target === null ? null : florbUri(action, target);
  const alias = aliasComponent(action);
  const panes = action.needs === 'pane' ? state.panes : action.needs === 'folder' ? state.panes.filter(pane => pane.kind === 'grid' && pane.sameOrigin) : [...state.panes, ...state.offMap];
  const folders = paneId === null ? [] : (data.panes[paneId]?.items ?? []).filter(item => item.tile.kind === 'folder');
  const needsChoice = action.needs !== 'none' && action.needs !== 'focus';
  const modes = action.needs === 'focus' ? focusOf(state.data).modes : [];
  return (
    <div class={`fsheet-action${open ? ' open' : ''}`} data-kind={action.kind}>
      <button class="fsheet-action-head" aria-expanded={open} onClick={onOpen}>
        <span class="fsheet-action-label">{action.label}</span>
        <span class="fsheet-action-uri">{uri ?? 'Pick…'}</span>
      </button>
      {open && (
        <div class="fsheet-action-body">
          {needsChoice && (
            <Chips label={action.needs === 'folder' ? 'Grid' : 'Pane'} options={panes.map(pane => ({ key: pane.id, label: pane.label }))} value={paneId ?? ''} onPick={key => {
                setPaneId(key);
                setFolder(null);
              }} />
          )}
          {action.needs === 'focus' &&
            (modes.length === 0 ? (
              <div class="fsheet-note">The layout has no focus modes. Make one in the layout editor.</div>
            ) : (
              <Chips label="Mode" options={modes.map(each => ({ key: each.id, label: each.name }))} value={mode ?? ''} onPick={setMode} />
            ))}
          {action.needs === 'miniPane' && <Chips label="Size" options={MINI_SIZES.map(option => ({ key: option.name, label: option.label }))} value={size} onPick={setSize} />}
          {action.needs === 'folder' && paneId !== null && (
            <Chips label="Folder" options={folders.map(item => ({ key: item.id, label: item.tile.kind === 'folder' ? item.tile.name : '' }))} value={folder ?? ''} onPick={setFolder} />
          )}
          {!picker && alias !== null && <div class="fsheet-note">Activity: {alias}</div>}
          <div class="fsheet-action-buttons">
            {picker ? (
              <button class="fsheet-primary" disabled={uri === null} onClick={() => uri !== null && call({ type: 'shortcutDone', uri, label: name })}>
                Make shortcut
              </button>
            ) : (
              <>
                <button
                  class="fsheet-secondary"
                  disabled={uri === null}
                  onClick={() => {
                    if (uri !== null) {
                      call({ type: 'copyText', text: uri }).then(() => notify('Copied the link.'));
                    }
                  }}
                >
                  Copy
                </button>
                <button class="fsheet-primary" disabled={uri === null} onClick={() => uri !== null && call({ type: 'runFlorbAction', uri })}>
                  Test
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
