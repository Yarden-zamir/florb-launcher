import { useEffect, useState } from 'preact/hooks';
import { press } from '../press';
import { parseNotifications, type NotificationEntry, type Shortcut } from '../protocol';
import { call, getState } from '../store';

export type MenuEntry = {
  readonly label: string;
  readonly run: () => void;
  readonly danger?: boolean;
};

export type MenuRequest = {
  /** The area that the menu belongs to, in CSS pixels of the page. */
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly title?: string;
  readonly entries: ReadonlyArray<MenuEntry>;
  /**
   * The app of the menu: its notifications (with Notification access) and its shortcuts (with Florb as the default
   * Home app) show above the entries.
   */
  readonly shortcutsOf?: string;
};

const WIDTH = 232;
const ROW = 46;
const NOTE_ROW = 62;
/** Notifications that the menu shows; the newest first. */
const NOTES_SHOWN = 3;

export function parseShortcuts(value: unknown): Shortcut[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The shortcuts are not a list');
  }
  return value.map(item => {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof item.id !== 'string' ||
      typeof item.label !== 'string'
    ) {
      throw new TypeError('A shortcut has no id or label');
    }
    return { id: item.id, label: item.label };
  });
}

/** A menu next to its anchor, below it when there is room, else above. A tap outside closes it. */
export function Menu({
  request,
  onClose,
}: {
  request: MenuRequest;
  onClose: () => void;
}) {
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  // The dot count says how many notifications come, so the menu has its height before they arrive.
  const expected = request.shortcutsOf === undefined ? 0 : Math.min(NOTES_SHOWN, getState().notifications.counts[request.shortcutsOf] ?? 0);
  const [notes, setNotes] = useState<NotificationEntry[] | null>(null);
  useEffect(() => {
    const packageName = request.shortcutsOf;
    if (packageName === undefined || expected === 0) {
      return;
    }
    let live = true;
    call({ type: 'notifications', packageName }).then(value => {
      if (live && value !== null) {
        setNotes(parseNotifications(value).slice(0, NOTES_SHOWN));
      }
    });
    return () => {
      live = false;
    };
  }, [request.shortcutsOf, expected]);
  const noteRows = notes === null ? expected : notes.length;

  useEffect(() => {
    const packageName = request.shortcutsOf;
    if (packageName === undefined) {
      return;
    }
    let live = true;
    call({ type: 'shortcuts', packageName }).then(value => {
      if (live && value !== null) {
        setShortcuts(parseShortcuts(value).slice(0, 4));
      }
    });
    return () => {
      live = false;
    };
  }, [request.shortcutsOf]);

  const rows =
    shortcuts.length +
    request.entries.length +
    (request.title === undefined ? 0 : 1);
  const height = rows * ROW + noteRows * NOTE_ROW + 12 + (shortcuts.length > 0 ? 9 : 0) + (noteRows > 0 ? 9 : 0);
  const { anchor } = request;
  const below = anchor.y + anchor.height + 6;
  const top =
    below + height < innerHeight - 24
      ? below
      : Math.max(24, anchor.y - height - 6);
  const left = Math.min(
    Math.max(12, anchor.x + anchor.width / 2 - WIDTH / 2),
    innerWidth - WIDTH - 12,
  );
  const choose = (run: () => void) => (event: PointerEvent) =>
    press(event, {
      onTap: () => {
        onClose();
        run();
      },
    });

  return (
    <div
      class="menu-layer"
      onPointerDown={event =>
        press(event, {
          onTap: onClose,
          onLongPress: () => {
            onClose();
            return false;
          },
        })
      }
    >
      <div
        class="menu"
        style={{ top: `${top}px`, left: `${left}px` }}
        onPointerDown={event => event.stopPropagation()}
      >
        {request.title !== undefined && (
          <div class="menu-title">{request.title}</div>
        )}
        {(notes ?? []).map(note => (
          <div key={note.key} class="menu-note" onPointerDown={choose(() => call({ type: 'openNotification', key: note.key }))}>
            <div class="menu-note-words">
              <div class="menu-note-title">{note.title}</div>
              <div class="menu-note-text">{note.text}</div>
            </div>
            {note.clearable && (
              <button
                class="menu-note-dismiss"
                aria-label={`Dismiss ${note.title}`}
                onPointerDown={event =>
                  press(event, {
                    onTap: () => {
                      setNotes(current => (current ?? []).filter(other => other.key !== note.key));
                      call({ type: 'dismissNotification', key: note.key });
                    },
                  })
                }
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {notes === null && expected > 0 && Array.from({ length: expected }, (_, index) => <div key={index} class="menu-note placeholder" />)}
        {noteRows > 0 && <div class="menu-divider" />}
        {shortcuts.map(shortcut => (
          <button
            key={shortcut.id}
            class="menu-entry shortcut"
            onPointerDown={choose(() => {
              if (request.shortcutsOf !== undefined) {
                call({
                  type: 'startShortcut',
                  packageName: request.shortcutsOf,
                  shortcutId: shortcut.id,
                });
              }
            })}
          >
            {shortcut.label}
          </button>
        ))}
        {shortcuts.length > 0 && <div class="menu-divider" />}
        {request.entries.map(entry => (
          <button
            key={entry.label}
            class={`menu-entry${entry.danger === true ? ' danger' : ''}`}
            onPointerDown={choose(entry.run)}
          >
            {entry.label}
          </button>
        ))}
      </div>
    </div>
  );
}
