import { useMemo, useState } from 'preact/hooks';
import type { AppEntry } from '../protocol';
import { byLabel, searchApps } from '../search/apps';
import { Icon } from './Icon';
import { RowButton, Sheet } from './Sheet';

/** A sheet that picks one app. */
export function AppList({ title, apps, onPick, onClose }: { title: string; apps: ReadonlyArray<AppEntry>; onPick: (app: AppEntry) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const sorted = useMemo(() => byLabel(apps), [apps]);
  const shown = searchApps(sorted, query);
  return (
    <Sheet title={title} onClose={onClose}>
      <input class="picker-filter" placeholder="Find an app" value={query} onInput={event => setQuery(event.currentTarget.value)} />
      {shown.map(app => (
        <RowButton key={app.packageName} label={app.label} icon={<Icon app={app} size={32} shape="rounded" />} onPress={() => onPick(app)} />
      ))}
    </Sheet>
  );
}
