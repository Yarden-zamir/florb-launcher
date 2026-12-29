/** The search pane (README R34): the search panel as a whole pane of the map. */
import { useState } from 'preact/hooks';
import type { LauncherData } from './model';
import type { LauncherState } from './protocol';
import { Notices } from './ui/Notices';
import { Page, usePageCommands } from './ui/Page';
import { SearchPanel } from './ui/SearchPanel';

export function SearchApp() {
  return <Page>{(state, { data }) => <Search state={state} data={data} />}</Page>;
}

function Search({ state, data }: { state: LauncherState; data: LauncherData }) {
  // A new panel on Home, or when the pane leaves the screen: the query is gone. `settings`: it opens with Search settings.
  const [round, setRound] = useState({ count: 0, settings: false });
  const restart = (settings = false) => setRound(({ count }) => ({ count: count + 1, settings }));
  usePageCommands(data, { openSearch: () => restart() }, () => restart(), command => command.type === 'searchSettings' && restart(true));
  return (
    <>
      <SearchPanel key={round.count} state={state} data={data} overlay={false} settingsAtStart={round.settings} onDone={() => restart()} />
      <Notices />
    </>
  );
}
