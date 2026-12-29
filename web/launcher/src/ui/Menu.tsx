import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { onTap, press } from '../press';
import { parseNotifications, type NotificationEntry, type Shortcut } from '../protocol';
import { startShortcut } from '../data';
import { call, getState } from '../store';
import { useFocusInside } from './focusInside';
import { useLayer } from './layers';
import { MenuIcon, type MenuIconName } from './MenuIcon';

export type MenuEntry = {
  readonly label: string;
  readonly run: () => void;
  readonly danger?: boolean;
  /** The line icon before the label. Missing: an empty place, so the labels line up. */
  readonly icon?: MenuIconName;
};

/** A choice of a row of chips above the entries, like the focus modes of the grid menu (README R81). */
export type MenuChip = { readonly label: string; readonly selected: boolean; readonly run: () => void };

export type MenuRequest = {
  /** The area that the menu belongs to, in CSS pixels of the page. */
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly title?: string;
  /** Chips under the title. A tap runs one and closes the menu. */
  readonly chips?: ReadonlyArray<MenuChip>;
  /** A line under the chips, in the colour of the title. */
  readonly note?: string;
  readonly entries: ReadonlyArray<MenuEntry>;
  /**
   * The app of the menu: its notifications (with Notification access) and its shortcuts (with Florb as the default
   * Home app) show above the entries.
   */
  readonly shortcutsOf?: string;
};

const WIDTH = 264;
/** Notifications that the menu shows; the newest first. */
const NOTES_SHOWN = 3;
/**
 * How long a menu waits for its shortcuts and notifications before it shows. An answer that comes later stays out, so
 * the menu never changes its size or place on the screen. The bridge answers in a few milliseconds; revisit if
 * menus open without shortcuts on a slow phone.
 */
export const MENU_WAIT_MS = 250;

/** What a menu of an app shows above its entries. */
type AppRows = { readonly shortcuts: ReadonlyArray<Shortcut>; readonly notes: ReadonlyArray<NotificationEntry> };
const NO_ROWS: AppRows = { shortcuts: [], notes: [] };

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

/**
 * The shortcuts and notifications of an app, all at once: null until both came, or until `MENU_WAIT_MS` passed. Then
 * the value never changes.
 */
function useAppRows(packageName: string | undefined): AppRows | null {
  // The rows remember their app, so a menu that changes its app never shows the rows of the one before.
  const [loaded, setLoaded] = useState<{ readonly packageName: string; readonly rows: AppRows } | null>(null);
  useEffect(() => {
    if (packageName === undefined) {
      return;
    }
    let shortcuts: ReadonlyArray<Shortcut> = [];
    let notes: ReadonlyArray<NotificationEntry> = [];
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        setLoaded({ packageName, rows: { shortcuts, notes } });
      }
    };
    const shortcutsCall = call({ type: 'shortcuts', packageName }).then(value => {
      if (value !== null) {
        shortcuts = parseShortcuts(value).slice(0, 4);
      }
    });
    // The dot count tells if there is anything to ask for.
    const notesCall =
      (getState().notifications.counts[packageName] ?? 0) === 0
        ? Promise.resolve()
        : call({ type: 'notifications', packageName }).then(value => {
            if (value !== null) {
              notes = parseNotifications(value).slice(0, NOTES_SHOWN);
            }
          });
    Promise.all([shortcutsCall, notesCall]).then(finish);
    const timer = setTimeout(finish, MENU_WAIT_MS);
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [packageName]);
  if (packageName === undefined) {
    return NO_ROWS;
  }
  return loaded?.packageName === packageName ? loaded.rows : null;
}

/** Where a menu of `height` goes: below its anchor when there is room, else above. */
function placeMenu(
  anchor: MenuRequest['anchor'],
  height: number,
  screen: { readonly width: number; readonly height: number },
): { readonly top: number; readonly left: number; readonly below: boolean } {
  const belowTop = anchor.y + anchor.height + 6;
  const below = belowTop + height < screen.height - 24;
  return {
    top: below ? belowTop : Math.max(24, anchor.y - height - 6),
    left: Math.min(Math.max(12, anchor.x + anchor.width / 2 - WIDTH / 2), screen.width - WIDTH - 12),
    below,
  };
}

/**
 * A menu next to its anchor. A tap outside closes it. It shows once its rows are known (`useAppRows`), at its measured
 * height, and from then on it never moves or changes its size: a dismissed notification keeps its row.
 */
export function Menu({
  request,
  onClose,
}: {
  request: MenuRequest;
  onClose: () => void;
}) {
  const rows = useAppRows(request.shortcutsOf);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (rows === null || element === null) {
      return;
    }
    // Before the first paint of the menu: measure, place, then show.
    const place = placeMenu(request.anchor, element.offsetHeight, { width: innerWidth, height: innerHeight });
    element.style.top = `${place.top}px`;
    element.style.left = `${place.left}px`;
    element.style.transformOrigin = place.below ? 'top center' : 'bottom center';
    element.style.visibility = 'visible';
  }, [rows, request.anchor]);

  useLayer(onClose, { holds: false });
  useFocusInside(box, rows !== null);

  const choose = (run: () => void) =>
    onTap(() => {
      onClose();
      run();
    });
  const shortcuts = rows?.shortcuts ?? [];
  const notes = rows?.notes ?? [];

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
      {rows !== null && (
        <div ref={box} class="menu" role="menu" tabIndex={-1} aria-label={request.title} onPointerDown={event => event.stopPropagation()}>
          {request.title !== undefined && <div class="menu-title" dir="auto">{request.title}</div>}
          {request.chips !== undefined && request.chips.length > 0 && (
            <div class="menu-chips">
              {request.chips.map(chip => (
                <button key={chip.label} class={`menu-chip${chip.selected ? ' selected' : ''}`} role="menuitemradio" aria-checked={chip.selected} onPointerDown={choose(chip.run)}>
                  {chip.label}
                </button>
              ))}
            </div>
          )}
          {request.note !== undefined && <div class="menu-title menu-note-line">{request.note}</div>}
          {notes.map(note =>
            dismissed.has(note.key) ? (
              <div key={note.key} class="menu-note dismissed">
                Dismissed
              </div>
            ) : (
              <div key={note.key} class="menu-note" role="menuitem" tabIndex={0} onPointerDown={choose(() => call({ type: 'openNotification', key: note.key }))}>
                <div class="menu-note-words">
                  <div class="menu-note-title" dir="auto">{note.title}</div>
                  <div class="menu-note-text" dir="auto">{note.text}</div>
                </div>
                {note.clearable && (
                  <button
                    class="menu-note-dismiss"
                    aria-label={`Dismiss ${note.title}`}
                    onPointerDown={onTap(() => {
                      setDismissed(current => new Set(current).add(note.key));
                      call({ type: 'dismissNotification', key: note.key });
                    })}
                  >
                    ✕
                  </button>
                )}
              </div>
            ),
          )}
          {notes.length > 0 && <div class="menu-divider" />}
          {shortcuts.map(shortcut => (
            <button
              key={shortcut.id}
              class="menu-entry shortcut"
              role="menuitem"
              dir="auto"
              onPointerDown={choose(() => {
                if (request.shortcutsOf !== undefined) {
                  startShortcut(request.shortcutsOf, shortcut.id);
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
              class={`menu-entry with-icon${entry.danger === true ? ' danger' : ''}`}
              role="menuitem"
              onPointerDown={choose(entry.run)}
            >
              <MenuIcon name={entry.icon} />
              <span>{entry.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
