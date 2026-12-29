/** What every launcher page starts with: its colours, its data, and a message when the data is broken. */
import { render, type ComponentChildren, type ComponentType } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import '../styles.css';
import { SWIPE_TRIGGERS } from '../actions';
import { applyTheme } from '../applyTheme';
import { useData, type DataResult } from '../data';
import type { LauncherData } from '../model';
import { onTap } from '../press';
import type { LauncherState } from '../protocol';
import { runAction, type PageActions } from '../runner';
import { call, onCommand, useLauncher, type Command } from '../store';
import { startIconCheck } from './iconCheck';
import { useFreshLayers } from './layers';
import { Notices } from './Notices';

export function mount(App: ComponentType): void {
  const root = document.getElementById('app');
  if (root === null) {
    throw new Error('The page has no #app element');
  }
  render(<App />, root);
  startIconCheck();
}

/** The launcher state and the data of the page, in the colours that the person picked. */
export function usePage(): { readonly state: LauncherState; readonly result: DataResult } {
  const state = useLauncher();
  const result = useData(state);
  const colors = result.kind === 'ok' ? result.colors : 'fixed';
  // Before the first paint: the page never shows Florb's colours first and the wallpaper's a frame later.
  useLayoutEffect(() => applyTheme(state.theme, colors), [state.theme, colors]);
  return { state, result };
}

export type PageData = Extract<DataResult, { kind: 'ok' }>;

/** A pane of the map (or of a card or portal): `children` gets the data once it reads. */
export function Page({ children }: { children: (state: LauncherState, page: PageData) => ComponentChildren }) {
  const { state, result } = usePage();
  useFreshLayers();
  if (result.kind === 'broken') {
    return (
      <>
        <div class="message" role="button" tabIndex={0} style={{ padding: `${state.insets.top + 40}px 24px` }} onPointerDown={onTap(() => call({ type: 'openSettings' }))}>
          The launcher data cannot be read: {result.message}. Restore a backup in the launcher settings, or fix the layout with the remote control.
        </div>
        <Notices />
      </>
    );
  }
  return <>{children(state, result)}</>;
}

/** Home, the pane that leaves the screen, or launcher settings' link to the search settings. All three close what is open. */
type Leave = Extract<Command, { type: 'home' | 'hidden' | 'searchSettings' }>;

/**
 * What the launcher asks of a pane: a swipe that turns no page and an action from another app run here, like the page's
 * own gestures. `onLeave` runs after `closeAll`. Back is not here: each layer closes itself (layers.ts).
 */
export function usePageCommands(data: LauncherData, actions: PageActions, closeAll: () => void, onLeave: (command: Leave) => void = () => undefined): void {
  const latest = useRef({ data, actions, closeAll, onLeave });
  latest.current = { data, actions, closeAll, onLeave };
  useEffect(
    () =>
      onCommand(command => {
        const now = latest.current;
        switch (command.type) {
          case 'swipe':
            runAction(now.data.gestures[SWIPE_TRIGGERS[command.direction]], now.data, now.actions);
            return;
          case 'run':
            now.closeAll();
            runAction(command.action, now.data, now.actions);
            return;
          case 'home':
          case 'hidden':
          case 'searchSettings':
            now.closeAll();
            now.onLeave(command);
        }
      }),
    [],
  );
}
