/**
 * The sheet page (SheetActivity.kt): a card from the bottom over the current screen. `#mode=add` is the add sheet
 * (README R61), `#mode=actions` the Florb actions list, `#mode=shortcut` the picker of Android's "create shortcut"
 * flow (README R60).
 */
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { applyTheme } from '../applyTheme';
import { useData } from '../data';
import { FOCUS_OFF } from '../focus';
import { call, onCommand, useLauncher } from '../store';
import { Notices } from '../ui/Notices';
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
  const state = useLauncher();
  const result = useData(state);
  // The add sheet writes whole grids back, so it starts from the stored layout, never from what a focus mode shows: the
  // write would remove the tiles that the mode hides, and store the ones that it swaps in (README R61, R81).
  const stored = useData({ data: state.data, focus: FOCUS_OFF });
  const colors = result.kind === 'ok' ? result.colors : 'fixed';
  useLayoutEffect(() => applyTheme(state.theme, colors), [state.theme, colors]);
  const [{ mode, url }] = useState(() => readHash(location.hash));
  const [closing, setClosing] = useState(false);
  const closed = useRef(false);
  /** A layer of the sheet that Back closes first, else null. */
  const layer = useRef<(() => void) | null>(null);

  const close = useCallback(() => {
    if (closed.current) {
      return;
    }
    closed.current = true;
    setClosing(true);
    call({ type: 'previewFrame', bounds: { x: 0, y: 0, width: 0, height: 0 } });
    setTimeout(() => call({ type: 'closeSheet' }), SLIDE_MS);
  }, []);
  const setLayer = useCallback((run: (() => void) | null) => {
    layer.current = run;
  }, []);

  useEffect(
    () =>
      onCommand(command => {
        if (command.type === 'back') {
          if (layer.current !== null) {
            layer.current();
          } else {
            close();
          }
        }
      }),
    [close],
  );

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
          <AddSite state={state} data={stored.data} initialUrl={url} onClose={close} setLayer={setLayer} />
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
