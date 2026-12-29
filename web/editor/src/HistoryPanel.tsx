/** The versions that the server kept (RC3.4, RC4). "Restore" loads one into the draft; Save writes it back. */
import { useEffect, useState } from 'preact/hooks';
import { InvalidConfigError, type Config } from '../../../src/config';
import type { KeptReason } from '../../../src/remote/protocol';
import type { KeptSummary } from '../../../server/api';
import { getHistory, getKept, SignedOutError } from './api';
import { ago, Button, Dialog, Sticker, type StickerTone } from './ui';

const REASON: Record<KeptReason, { text: string; tone: StickerTone; tip: string }> = {
  replaced: { text: 'Replaced', tone: 'ok', tip: 'A normal save replaced this version.' },
  'conflict-replaced': { text: 'Conflict: replaced', tone: 'warn', tip: 'A newer edit from an older revision replaced this version.' },
  'conflict-lost': { text: 'Conflict: lost', tone: 'other', tip: 'This edit came from an older revision and was older than the stored version, so the server did not apply it.' },
  unreadable: { text: 'Unreadable', tone: 'other', tip: 'The phone could not read this layout of its own, and took the server version. The editor cannot open it; bin/florb-remote.mjs kept prints it.' },
};

type HistoryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly history: ReadonlyArray<KeptSummary> }
  | { readonly kind: 'failed'; readonly message: string };

export function HistoryPanel({
  revision,
  onRestore,
  onClose,
  onSignedOut,
}: {
  /** The revision of the draft's server version; reloads the list when it changes. */
  revision: number;
  onRestore: (kept: KeptSummary, config: Config) => void;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const [state, setState] = useState<HistoryState>({ kind: 'loading' });
  const [problem, setProblem] = useState<string | null>(null);
  const now = Date.now();

  useEffect(() => {
    let live = true;
    getHistory()
      .then(history => live && setState({ kind: 'ready', history }))
      .catch((error: unknown) => {
        if (error instanceof SignedOutError) {
          onSignedOut();
        } else if (live) {
          setState({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => {
      live = false;
    };
  }, [revision, onSignedOut]);

  const restore = async (kept: KeptSummary) => {
    setProblem(null);
    try {
      const full = await getKept(kept.id);
      onRestore(kept, full.config);
    } catch (error) {
      if (error instanceof SignedOutError) {
        onSignedOut();
      } else if (error instanceof InvalidConfigError) {
        setProblem(`Revision ${kept.revision} does not pass today's checks (${error.message}), so it cannot open in the editor.`);
      } else {
        setProblem(error instanceof Error ? error.message : String(error));
      }
    }
  };

  return (
    <Dialog title="History" onClose={onClose}>
      <p class="muted small">The server keeps the last 50 replaced versions, and the last 50 of conflicts. Restore loads one into the editor; Save writes it as a new revision.</p>
      {problem !== null && <div class="banner error">{problem}</div>}
      {state.kind === 'loading' && <p>Loading…</p>}
      {state.kind === 'failed' && <div class="banner error">{state.message}</div>}
      {state.kind === 'ready' && state.history.length === 0 && <p>No kept versions yet.</p>}
      {state.kind === 'ready' && state.history.length > 0 && (
        <ul class="history">
          {state.history.map((kept, index) => {
            const reason = REASON[kept.reason];
            return (
              <li key={kept.id}>
                <span class="mono strong">r{kept.revision}</span>
                <Sticker tone={reason.tone} tip={reason.tip} tilt={index % 2 === 0 ? -2 : 2}>
                  {reason.text}
                </Sticker>
                <span class="history-by">
                  {kept.by}
                  <span class="muted small"> · edited {ago(kept.editedAt, now)} · kept {ago(kept.keptAt, now)}</span>
                </span>
                <Button tip={`Load revision ${kept.revision} into the editor. Nothing changes on the server until you save.`} onClick={() => restore(kept)}>
                  Restore
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
