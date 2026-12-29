/**
 * The sheet page (SheetActivity.kt): a card from the bottom over the current screen. `#mode=add` is the add sheet
 * (README R61), `#mode=actions` the Florb actions list, `#mode=shortcut` the picker of Android's "create shortcut"
 * flow (README R60).
 */
import type { ComponentChildren } from 'preact';
import { useCallback, useRef, useState } from 'preact/hooks';
import { useData } from '../data';
import { FOCUS_OFF } from '../focus';
import { call } from '../store';
import { useLayer } from '../ui/layers';
import { Notices } from '../ui/Notices';
import { usePage } from '../ui/Page';
import { ActionList } from './ActionList';
import { AddSite } from './AddSite';
import { SLIDE_MS } from './parts';

export type SheetMode = 'add' | 'actions' | 'shortcut';

/** The mode and the address of the page's hash. An unknown mode is a broken start, so it throws. */
export function readHash(hash: string): { readonly mode: SheetMode; readonly url: string | null } {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const mode = params.get('mode') ?? 'add';
  if (mode !== 'add' && mode !== 'actions' && mode !== 'shortcut') {
    throw new TypeError(`The sheet has no mode ${mode}`);
  }
  return { mode, url: params.get('url') };
}

export function SheetApp() {
  const { state, result } = usePage();
  // The add sheet writes whole grids back, so it starts from the stored layout, never from what a focus mode shows: the
  // write would remove the tiles that the mode hides, and store the ones that it swaps in (README R61, R81).
  const stored = useData({ data: state.data, focus: FOCUS_OFF });
  const [{ mode, url }] = useState(() => readHash(location.hash));
  const [closing, setClosing] = useState(false);
  const closed = useRef(false);

  const close = useCallback(() => {
    if (closed.current) {
      return;
    }
    closed.current = true;
    setClosing(true);
    call({ type: 'previewFrame', bounds: { x: 0, y: 0, width: 0, height: 0 } });
    setTimeout(() => call({ type: 'closeSheet' }), SLIDE_MS);
  }, []);
  // The sheet is no pane: there is no pager to hold.
  useLayer(close, { holds: false });

  if (result.kind !== 'ok' || stored.kind !== 'ok') {
    return (
      <Frame closing={closing} onClose={close} bottom={state.insets.bottom + state.insets.ime}>
        <p class="fsheet-note">The launcher data cannot be read: {result.kind !== 'ok' ? result.message : ''}.</p>
      </Frame>
    );
  }
  return (
    <>
      <Frame closing={closing} onClose={close} bottom={state.insets.bottom + state.insets.ime}>
        {mode === 'add' ? (
          <AddSite state={state} data={stored.data} initialUrl={url} onClose={close} />
        ) : (
          <ActionList state={state} data={result.data} picker={mode === 'shortcut'} />
        )}
      </Frame>
      <Notices />
    </>
  );
}

/** The shade and the card. A tap on the shade closes the sheet. The card slides in with transforms only. */
function Frame({ closing, onClose, bottom, children }: { closing: boolean; onClose: () => void; bottom: number; children: ComponentChildren }) {
  return (
    <div class={`fsheet-layer${closing ? ' closing' : ''}`} onClick={event => event.target === event.currentTarget && onClose()}>
      <div class="fsheet" style={{ paddingBottom: `${bottom + 16}px` }}>
        <div class="fsheet-grip" />
        {children}
      </div>
    </div>
  );
}
