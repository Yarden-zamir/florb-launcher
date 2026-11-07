/** The search pane (README R34): the search panel as a whole pane of the map. */
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { SWIPE_TRIGGERS } from './actions';
import { applyTheme } from './applyTheme';
import { useData } from './data';
import { runAction } from './runner';
import { call, onCommand, useLauncher } from './store';
import { Notices } from './ui/Notices';
import { SearchPanel } from './ui/SearchPanel';

export function SearchApp() {
  const state = useLauncher();
  const result = useData(state.data);
  const colors = result.kind === 'ok' ? result.data.grid.colors : 'fixed';
  // Before the first paint: the page never shows Florb's colours first and the wallpaper's a frame later.
  useLayoutEffect(() => applyTheme(state.theme, colors), [state.theme, colors]);
  // A new panel on Home, Back or when the pane leaves the screen: the query is gone.
  const [round, setRound] = useState(0);
  // Launcher settings > Search settings: the next panel opens with them.
  const [settingsAtStart, setSettingsAtStart] = useState(false);
  const data = result.kind === 'ok' ? result.data : null;

  useEffect(
    () =>
      onCommand(command => {
        if (command.type === 'swipe' || command.type === 'run') {
          // The global gestures of the app grids apply here too, like on the app list.
          if (data !== null) {
            runAction(command.type === 'run' ? command.action : data.gestures[SWIPE_TRIGGERS[command.direction]], data, { openSearch: () => setRound(value => value + 1) });
          }
          return;
        }
        setSettingsAtStart(command.type === 'searchSettings');
        setRound(value => value + 1);
      }),
    [data],
  );

  if (data === null) {
    return <div class="message" style={{ padding: `${state.insets.top + 40}px 24px` }}>The launcher data cannot be read: {result.kind === 'broken' ? result.message : ''}.</div>;
  }
  return (
    <>
      <SearchPanel key={round} state={state} data={data} overlay={false} settingsAtStart={settingsAtStart} onDone={() => setRound(value => value + 1)} onQuery={open => call({ type: 'backLayer', open })} />
      <Notices />
    </>
  );
}
