/**
 * The editor session: the server version, the draft, and the sync with the server.
 * - The live socket (src/remote/live.ts) sends the status after each change on the server (RC14, RC22). While the
 *   socket is down, each failed open asks `GET /api/status` once, so the page still catches up and sees a sign-out.
 * - Without local edits, a new server version replaces the draft at once.
 * - With local edits, a new server version waits in `incoming` until the person picks "Reload" or "Keep my edit".
 * - A save sends the revision that the draft started from and the time of the last edit (RC3).
 * - The browser keeps the unsaved draft (draftStore.ts). When the sign-in ends, the draft stays on the page too (RC27).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { InvalidConfigError, type Config } from '../../../src/config';
import { InvalidMessageError, liveAddress, sameConfig, type InstalledApp, type Status, type Stored, type WidgetsUpload } from '../../../src/remote/protocol';
import { connectLive, type SocketLike } from '../../../src/remote/live';
import { CLIENT, getApps, getConfig, getStatus, getWidgets, OfflineError, putConfig, SignedOutError } from './api';
import { loadDraft, storeDraft } from './draftStore';

const UNDO_LIMIT = 100;

export type Draft = {
  /** The server version that the draft started from. Its revision is the base of the next save. */
  readonly base: Stored;
  readonly config: Config;
  /** The time of the last unsaved edit, like the phone's `editedAt` (RC3), or null when the draft equals `base`. */
  readonly editedAt: number | null;
  readonly undo: ReadonlyArray<Config>;
  readonly redo: ReadonlyArray<Config>;
  /** A newer server version that arrived while the draft had edits. */
  readonly incoming: Stored | null;
  /** The last save lost the conflict rule: the server kept a newer edit. */
  readonly lost: boolean;
};

export type Session =
  | { readonly kind: 'loading' }
  | { readonly kind: 'signed-out' }
  /** The server has no layout yet: the phone sends it on the first sync (RC9). */
  | { readonly kind: 'empty' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly draft: Draft };

export type Notice = { readonly id: number; readonly text: string; readonly tone: 'info' | 'error' };

function describeProblem(problem: unknown): string {
  if (problem instanceof InvalidMessageError || problem instanceof InvalidConfigError) {
    return `The server layout does not pass the checks: ${problem.message}.`;
  }
  return problem instanceof Error ? problem.message : String(problem);
}

function fresh(base: Stored): Draft {
  return { base, config: base.config, editedAt: null, undo: [], redo: [], incoming: null, lost: false };
}

export function useSession() {
  const [session, setSession] = useState<Session>({ kind: 'loading' });
  const [status, setStatus] = useState<Status | null>(null);
  const [apps, setApps] = useState<ReadonlyArray<InstalledApp>>([]);
  const [widgets, setWidgets] = useState<WidgetsUpload | null>(null);
  const [saving, setSaving] = useState(false);
  const [notices, setNotices] = useState<ReadonlyArray<Notice>>([]);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [live, setLive] = useState(false);
  /** The Access session ended. An open draft stays on the page. */
  const [signedOut, setSignedOut] = useState(false);
  const signedOutRef = useRef(signedOut);
  signedOutRef.current = signedOut;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const savingRef = useRef(false);
  /** A status that came while a save ran. It can be the save itself, so it waits until the draft has the new base. */
  const heldStatus = useRef<Status | null>(null);
  const appsAt = useRef<number | null>(null);
  const widgetsAt = useRef<number | null>(null);
  const noticeId = useRef(0);

  const notify = useCallback((text: string, tone: Notice['tone'] = 'info') => {
    const id = (noticeId.current += 1);
    setNotices(list => [...list.slice(-3), { id, text, tone }]);
    window.setTimeout(() => setNotices(list => list.filter(notice => notice.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);

  const fail = useCallback((problem: unknown) => {
    if (problem instanceof SignedOutError) {
      setSignedOut(true);
      setSession(current => (current.kind === 'ready' ? current : { kind: 'signed-out' }));
      return;
    }
    notify(describeProblem(problem), 'error');
  }, [notify]);

  /** Takes a server version: at once without edits, else it waits in `incoming`. */
  const receive = useCallback((stored: Stored | null) => {
    const current = sessionRef.current;
    if (stored === null) {
      if (current.kind !== 'ready') {
        setSession({ kind: 'empty' });
      }
      return;
    }
    if (current.kind !== 'ready') {
      const saved = loadDraft();
      if (saved === null || sameConfig(saved.config, stored.config)) {
        setSession({ kind: 'ready', draft: fresh(stored) });
        return;
      }
      const incoming = stored.revision === saved.base.revision ? null : stored;
      setSession({ kind: 'ready', draft: { ...fresh(saved.base), config: saved.config, editedAt: saved.editedAt, undo: [saved.base.config], incoming } });
      notify('Your unsaved edits are back.');
      return;
    }
    const { draft } = current;
    if (stored.revision === draft.base.revision || stored.revision === draft.incoming?.revision) {
      return;
    }
    if (draft.editedAt !== null && sameConfig(draft.config, stored.config)) {
      // The save of this draft whose answer never came, or the same edits from another tab.
      setSession({ kind: 'ready', draft: { ...fresh(stored), undo: draft.undo } });
      return;
    }
    if (draft.editedAt === null) {
      setSession({ kind: 'ready', draft: { ...fresh(stored), undo: draft.undo } });
      notify(`The layout changed on the server: revision ${stored.revision} by ${stored.by}.`);
      return;
    }
    setSession({ kind: 'ready', draft: { ...draft, incoming: stored } });
  }, [notify]);

  /** Takes a status from the socket, or asks the server for one, and loads what changed. */
  const check = useCallback(async (pushed?: Status) => {
    try {
      const next = pushed ?? (await getStatus());
      setSignedOut(false);
      if (savingRef.current) {
        heldStatus.current = next;
        return;
      }
      setStatus(next);
      setCheckedAt(Date.now());
      const current = sessionRef.current;
      const known = current.kind === 'ready' ? (current.draft.incoming ?? current.draft.base).revision : null;
      if (current.kind === 'loading' || current.kind === 'empty' || current.kind === 'failed' || known !== next.revision) {
        receive(await getConfig());
      }
      if (next.appsUploadedAt !== appsAt.current) {
        appsAt.current = next.appsUploadedAt;
        setApps((await getApps())?.apps ?? []);
      }
      if (next.widgetsUploadedAt !== widgetsAt.current) {
        widgetsAt.current = next.widgetsUploadedAt;
        setWidgets(await getWidgets());
      }
    } catch (problem) {
      if (sessionRef.current.kind === 'ready' && problem instanceof OfflineError) {
        // The top bar says "reconnecting", and each failed open of the socket asks again.
        return;
      }
      if (sessionRef.current.kind === 'loading' && !(problem instanceof SignedOutError)) {
        setSession({ kind: 'failed', message: describeProblem(problem) });
        return;
      }
      fail(problem);
    }
  }, [fail, receive]);

  useEffect(() => {
    const connection = connectLive(
      liveAddress(window.location.origin, CLIENT),
      {
        onStatus: next => {
          setLive(true);
          check(next);
        },
        onDown: () => {
          setLive(false);
          if (!signedOutRef.current) {
            check();
          }
        },
        onProblem: message => notify(message, 'error'),
      },
      // The DOM handler types take an event argument; the client sets plain handlers, which a browser calls the same way.
      address => new WebSocket(address) as unknown as SocketLike,
    );
    // Back from a sign-in in another tab: the page goes on at once.
    const onFocus = () => signedOutRef.current && check();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      connection.close();
    };
  }, [check, notify]);

  // In the same turn as the edit, not after the next paint: the tab can close in between.
  useLayoutEffect(() => {
    if (session.kind === 'ready') {
      const { base, config, editedAt } = session.draft;
      storeDraft(editedAt === null ? null : { base, config, editedAt });
    }
  }, [session]);

  const updateDraft = useCallback((change: (draft: Draft) => Draft | null) => {
    setSession(current => {
      if (current.kind !== 'ready') {
        return current;
      }
      const next = change(current.draft);
      return next === null ? current : { kind: 'ready', draft: next };
    });
  }, []);

  /** One undoable edit. A change that returns the same config or null does nothing. */
  const edit = useCallback((change: (config: Config) => Config | null) => {
    updateDraft(draft => {
      const config = change(draft.config);
      if (config === null || config === draft.config) {
        return null;
      }
      return { ...draft, config, editedAt: Date.now(), undo: [...draft.undo, draft.config].slice(-UNDO_LIMIT), redo: [] };
    });
  }, [updateDraft]);

  const undo = useCallback(() => {
    updateDraft(draft => {
      const previous = draft.undo.at(-1);
      return previous === undefined ? null : { ...draft, config: previous, editedAt: Date.now(), undo: draft.undo.slice(0, -1), redo: [...draft.redo, draft.config] };
    });
  }, [updateDraft]);

  const redo = useCallback(() => {
    updateDraft(draft => {
      const next = draft.redo.at(-1);
      return next === undefined ? null : { ...draft, config: next, editedAt: Date.now(), undo: [...draft.undo, draft.config], redo: draft.redo.slice(0, -1) };
    });
  }, [updateDraft]);

  /** Drops the local edits and takes the newer server version. */
  const reload = useCallback(() => {
    updateDraft(draft => (draft.incoming === null ? { ...fresh(draft.base), undo: [...draft.undo, draft.config] } : { ...fresh(draft.incoming), undo: [...draft.undo, draft.config] }));
  }, [updateDraft]);

  /**
   * Keeps the local edits over the newer server version: the draft now starts from that version, so the next save
   * replaces it, and the server keeps the replaced version in the history (RC3.4).
   */
  const keep = useCallback(() => {
    updateDraft(draft => (draft.incoming === null ? null : { ...draft, base: draft.incoming, incoming: null, lost: false, editedAt: Date.now() }));
  }, [updateDraft]);

  const save = useCallback(async () => {
    const current = sessionRef.current;
    if (current.kind !== 'ready' || savingRef.current) {
      return;
    }
    const { draft } = current;
    const { editedAt } = draft;
    if (editedAt === null) {
      return;
    }
    setSaving(true);
    savingRef.current = true;
    try {
      const result = await putConfig(draft.base.revision, editedAt, draft.config);
      switch (result.kind) {
        case 'accepted':
        case 'unchanged':
          // Edits made while the save ran stay as edits on top of the saved version.
          updateDraft(latest =>
            latest.config === draft.config
              ? { ...fresh(result.current), undo: latest.undo }
              : { ...latest, base: result.current, incoming: null, lost: false },
          );
          notify(result.kind === 'accepted' ? `Saved as revision ${result.current.revision}. A phone in front takes it at once.` : 'The server has this layout already.');
          break;
        case 'rejected':
          updateDraft(latest => ({ ...latest, incoming: result.current, lost: true }));
          break;
        case 'refused':
          notify(`The server refused the layout: ${result.error}`, 'error');
          break;
      }
    } catch (problem) {
      fail(problem);
    } finally {
      setSaving(false);
      savingRef.current = false;
      const held = heldStatus.current;
      heldStatus.current = null;
      if (held !== null) {
        // Preact renders the new base in a microtask, before this timer, so the held status compares against it.
        window.setTimeout(() => check(held), 0);
      }
    }
  }, [check, fail, notify, updateDraft]);

  return { session, status, apps, widgets, saving, notices, checkedAt, live, signedOut, notify, edit, undo, redo, reload, keep, save };
}
