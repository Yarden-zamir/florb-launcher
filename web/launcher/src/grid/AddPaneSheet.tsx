import { useState } from 'preact/hooks';
import { DEFAULT_APP_WIDGET_GRID } from '../../../../src/appWidgetGrid';
import { newAndroidWidgetPane, newId, newSitePane, newWidgetPane, type PaneSpec } from '../../../../src/config';
import { onTap } from '../press';
import { PANE_KIND_NAMES, type Json, type LauncherState, type PaneRef } from '../protocol';
import { call } from '../store';
import { RowButton, Sheet, SheetButton } from '../ui/Sheet';
import { EXAMPLE_WIDGET } from '../widget';

/**
 * Grid menu > "Add pane here…" (README R68): pick a pane of the layout for a portal, or make a new off-map pane for it.
 * Off-map panes come first: a pane on the map leaves its map cell while a portal shows it.
 */
export function AddPaneSheet({
  state: { panes, offMap, paneId: selfId },
  size,
  onPick,
  onClose,
}: {
  /** The page of the state cannot show itself. */
  state: Pick<LauncherState, 'panes' | 'offMap' | 'paneId'>;
  /** The cells of the new portal: a new Android widget pane gets the same cell grid. */
  size: { readonly w: number; readonly h: number };
  /** The pane to show: one of the layout, or a new one that the launcher added. The sheet closed already. */
  onPick: (paneId: string) => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const row = (pane: PaneRef, where: string) => (
    <RowButton key={pane.id} label={pane.label} detail={`${PANE_KIND_NAMES[pane.kind]} · ${where}`} onPress={() => {
        onClose();
        onPick(pane.id);
      }}
    />
  );
  const create = (pane: PaneSpec) => {
    onClose();
    call({ type: 'addPane', pane: pane as unknown as Json }).then(added => added === true && onPick(pane.id));
  };
  const addSite = () => {
    const text = url.trim();
    const pane = newSitePane(text.includes('://') ? text : `https://${text}`, null, newId('site'));
    if (pane === null) {
      setProblem('Type an https address, for example example.com');
      return;
    }
    create(pane);
  };
  return (
    <Sheet title="Add pane here" onClose={onClose}>
      <div class="row-detail">The pane shows here and takes your taps and scrolls. Long-press it to move, resize or remove it.</div>
      <SheetButton
        label="New Android widgets pane"
        onPress={() => create({ ...newAndroidWidgetPane(null, newId('widgets')), appWidgets: { ...DEFAULT_APP_WIDGET_GRID, columns: size.w, rows: size.h, screenRows: size.h, margin: 0 } })}
      />
      <SheetButton label="New web widget" onPress={() => create(newWidgetPane(EXAMPLE_WIDGET, null, newId('widget')))} />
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
        <button class="row-button" onPointerDown={onTap(addSite)}>
          Add
        </button>
      </div>
      {problem !== null && <div class="row-detail">{problem}</div>}
      {offMap.filter(pane => pane.id !== selfId).map(pane => row(pane, 'off the map'))}
      {panes.filter(pane => pane.id !== selfId).map(pane => row(pane, 'leaves its map cell'))}
    </Sheet>
  );
}
