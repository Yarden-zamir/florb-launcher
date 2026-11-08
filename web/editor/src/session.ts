/**
 * The editor session: the server version, the draft, and the sync with the server.
 * - The editor asks `GET /api/status` every `POLL_MS` while the page is visible (RC14).
 * - Without local edits, a new server version replaces the draft at once.
 * - With local edits, a new server version waits in `incoming` until the person picks "Reload" or "Keep my edit".
 * - A save sends the revision that the draft started from and the time of the last edit (RC3).
 */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { InvalidConfigError, type Config } from '../../../src/config';
import { InvalidMessageError, type InstalledApp, type Stored, type WidgetsUpload } from '../../../src/remote/protocol';
import type { Status } from '../../../server/api';
import { getApps, getConfig, getStatus, getWidgets, putConfig, SignedOutError } from './api';

export const POLL_MS = 4000;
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
    return `The server layout does not pass the checks: ${problem.message}. A version 1 layout needs bin/florb-remote.mjs convert-v1 first.`;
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
  const [polledAt, setPolledAt] = useState<number | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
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
      setSession({ kind: 'signed-out' });
      return;
    }
    notify(describeProblem(problem), 'error');
  }, [notify]);

  /** Takes a server version: at once without edits, else it waits in `incoming`. */
  const receive = useCallback((stored: Stored | null) => {
    const current = sessionRef.current;
    if (stored === null) {
      setSession({ kind: 'empty' });
      return;
    }
    if (current.kind !== 'ready') {
      setSession({ kind: 'ready', draft: fresh(stored) });
      return;
    }
    const { draft } = current;
    if (stored.revision === draft.base.revision || stored.revision === draft.incoming?.revision) {
      return;
    }
    if (draft.editedAt === null) {
      setSession({ kind: 'ready', draft: { ...fresh(stored), undo: draft.undo } });
      notify(`The layout changed on the server: revision ${stored.revision} by ${stored.by}.`);
      return;
    }
    setSession({ kind: 'ready', draft: { ...draft, incoming: stored } });
  }, [notify]);

  const poll = useCallback(async () => {
    try {
      const next = await getStatus();
      setStatus(next);
      setPolledAt(Date.now());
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
      if (sessionRef.current.kind === 'loading' && !(problem instanceof SignedOutError)) {
        setSession({ kind: 'failed', message: describeProblem(problem) });
        return;
      }
      fail(problem);
    }
  }, [fail, receive]);

  useEffect(() => {
    poll();
    // Known limit: each status call writes the editor's "last seen" time to the Durable Object. At 4 s that is
    // about 900 writes per open hour. Revisit if the store nears its daily write limit.
    const timer = window.setInterval(() => {
      if (sessionRef.current.kind !== 'signed-out' && document.visibilityState === 'visible') {
        poll();
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [poll]);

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
    if (current.kind !== 'ready' || saving) {
      return;
    }
    const { draft } = current;
    const { editedAt } = draft;
    if (editedAt === null) {
      return;
    }
    setSaving(true);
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
          notify(result.kind === 'accepted' ? `Saved as revision ${result.current.revision}. The phone takes it on its next sync.` : 'The server has this layout already.');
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
    }
  }, [fail, notify, saving, updateDraft]);

  return { session, status, apps, widgets, saving, notices, polledAt, notify, edit, undo, redo, reload, keep, save };
}
