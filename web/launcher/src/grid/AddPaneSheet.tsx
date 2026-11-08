import { useState } from 'preact/hooks';
import { DEFAULT_APP_WIDGET_GRID } from '../../../../src/appWidgetGrid';
import { newAndroidWidgetPane, newId, newSitePane, newWidgetPane, type PaneSpec } from '../../../../src/config';
import { press } from '../press';
import type { PaneKind, PaneRef } from '../protocol';
import { Sheet, SheetButton } from '../ui/Sheet';
import { EXAMPLE_WIDGET } from '../widget';

const KIND_NAMES: Readonly<Record<PaneKind, string>> = {
  grid: 'App grid',
  drawer: 'App list',
  search: 'Search',
  site: 'Website',
  widget: 'Widget',
  appWidgets: 'Android widgets',
};

/**
 * Grid menu > "Add pane here…" (README R68): pick a pane of the layout for a portal, or make a new off-map pane for it.
 * Off-map panes come first: a pane on the map leaves its map cell while a portal shows it.
 */
export function AddPaneSheet({
  panes,
  offMap,
  selfId,
  size,
  bottom,
  onPick,
  onCreate,
  onClose,
}: {
  panes: ReadonlyArray<PaneRef>;
  offMap: ReadonlyArray<PaneRef>;
  /** This grid: it cannot show itself. */
  selfId: string;
  /** The cells of the new portal: a new Android widget pane gets the same cell grid. */
  size: { readonly w: number; readonly h: number };
  bottom: number;
  onPick: (paneId: string) => void;
  onCreate: (pane: PaneSpec) => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const row = (pane: PaneRef, where: string) => (
    <div key={pane.id} class="row" onPointerDown={event => press(event, { onTap: () => onPick(pane.id) })}>
      <span class="row-label">{pane.label}</span>
      <span class="row-detail">
        {KIND_NAMES[pane.kind]} · {where}
      </span>
    </div>
  );
  const addSite = () => {
    const text = url.trim();
    const pane = newSitePane(text.includes('://') ? text : `https://${text}`, null, newId('site'));
    if (pane === null) {
      setProblem('Type an https address, for example example.com');
      return;
    }
    onCreate(pane);
  };
  return (
    <Sheet title="Add pane here" bottom={bottom} onClose={onClose}>
      <div class="row-detail">The pane shows here and takes your taps and scrolls. Long-press it to move, resize or remove it.</div>
      <SheetButton
        label="New Android widgets pane"
        onPress={() => onCreate({ ...newAndroidWidgetPane(null, newId('widgets')), appWidgets: { ...DEFAULT_APP_WIDGET_GRID, columns: size.w, rows: size.h, screenRows: size.h, margin: 0 } })}
      />
      <SheetButton label="New web widget" onPress={() => onCreate(newWidgetPane(EXAMPLE_WIDGET, null, newId('widget')))} />
      <div class="row">
        <input
          class="sheet-input"
          type="url"
          inputMode="url"
          placeholder="New website: example.com"
          aria-label="Website address"
          value={url}
          onInput={event => {
            setUrl((event.currentTarget as HTMLInputElement).value);
            setProblem(null);
          }}
          onKeyDown={event => event.key === 'Enter' && addSite()}
        />
        <button class="row-button" onPointerDown={event => press(event, { onTap: addSite })}>
          Add
        </button>
      </div>
      {problem !== null && <div class="row-detail">{problem}</div>}
      {offMap.filter(pane => pane.id !== selfId).map(pane => row(pane, 'off the map'))}
      {panes.filter(pane => pane.id !== selfId).map(pane => row(pane, 'leaves its map cell'))}
    </Sheet>
  );
}
