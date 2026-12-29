/**
 * The unsaved draft in the browser (RC27), so it survives a login, a reload and a closed tab. There is one place for it:
 * the last tab with an edit owns it. A tab that does not own it asks before it closes (`isStored`).
 */
import { CONFIG_VERSION, type Config } from '../../../src/config';
import { parseStored, type Stored } from '../../../src/remote/protocol';

const KEY = 'florb.editor.draft';
const TAB = crypto.randomUUID();

/** The edits: the server version that they started from, the layout with them, and the time of the last one. */
export type SavedDraft = { readonly base: Stored; readonly config: Config; readonly editedAt: number };

function read(): (SavedDraft & { readonly tab: string }) | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** Stores the edits, or with null removes those of this tab. */
export function storeDraft(draft: SavedDraft | null): void {
  try {
    if (draft !== null) {
      localStorage.setItem(KEY, JSON.stringify({ tab: TAB, base: draft.base, config: draft.config, editedAt: draft.editedAt }));
    } else if (read()?.tab === TAB) {
      localStorage.removeItem(KEY);
    }
  } catch {
    // The browser has no space or no storage: `isStored` answers false, so the page asks before it closes.
  }
}

/** True when the browser holds the edits of `editedAt` of this tab. */
export function isStored(editedAt: number): boolean {
  const saved = read();
  return saved?.tab === TAB && saved.editedAt === editedAt;
}

/** The edits of an earlier page. The layout may have a problem that the server would refuse: the editor shows it. */
export function loadDraft(): SavedDraft | null {
  const saved = read();
  try {
    return saved === null || saved.config.version !== CONFIG_VERSION || !Array.isArray(saved.config.panes) || typeof saved.editedAt !== 'number'
      ? null
      : { base: parseStored(saved.base), config: saved.config, editedAt: saved.editedAt };
  } catch {
    return null;
  }
}
