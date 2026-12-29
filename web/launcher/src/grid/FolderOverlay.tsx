import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { appName } from '../data';
import type { ResolvedFolderStyle } from '../folderStyle';
import { tileApps } from '../grid';
import { NAME_LIMIT, type GridSettings } from '../model';
import { onTap } from '../press';
import type { AppEntry } from '../protocol';
import { call, useLauncher } from '../store';
import { useLayer } from '../ui/layers';
import { TileIcon } from '../ui/TileIcon';
import { iconRadius } from './metrics';
import type { Slot } from './FolderTile';
import { OVERLAY_ROWS, overlaySlotAt, type OverlayGeometry } from './overlayGeometry';

/**
 * An open folder or the open recent apps, full screen over a dimmed launcher: the name and the tiles in pages of
 * 3 × 4, with dots. Swipe sideways between pages. A tap that is not on a tile closes it. GridApp keeps the page
 * (`page`, `onPage`): a drag that rests at a side edge turns it.
 *
 * Rename: a tap on the name turns it into a text field at the same place and size, and opens the keyboard. Enter or
 * a tap outside keeps the new name; Back, also when the keyboard takes it, keeps the old one, and so does an empty name.
 *
 * The folder's style (README R85) sets the colour and the blur behind it; `geometry` has the style's columns.
 */
export function FolderOverlay({
  style,
  hint,
  name,
  slots,
  apps,
  grid,
  geometry,
  renamable,
  hidden,
  dropAt,
  leaving,
  note,
  page,
  onPage,
  pressSlot,
  onClose,
  onRename,
  badgeOf,
}: {
  style: ResolvedFolderStyle;
  /** A short line under the name: why a dynamic folder has no manual order (README R85). */
  hint?: string;
  name: string;
  /** The tiles in the order to show; while a tile drags, the order with the gap where it would land. */
  slots: ReadonlyArray<Slot>;
  apps: ReadonlyMap<string, AppEntry>;
  grid: GridSettings;
  geometry: OverlayGeometry;
  /** False with Lock layout, and for the recent apps of the action. */
  renamable: boolean;
  hidden: string | null;
  /** The place in `slots` where the dragged tile lands: it shows the drop place there. */
  dropAt: number | null;
  /** The dragged tile left the folder: fade out, but keep the elements until the drag ends. */
  leaving: boolean;
  /** A text and a button in place of the tiles (the recent apps without usage access). */
  note?: { readonly text: string; readonly action?: { readonly label: string; readonly run: () => void } };
  /** The page that shows. A swipe reports a new one with `onPage`; a new `page` from GridApp scrolls there. */
  page: number;
  onPage: (page: number) => void;
  pressSlot: (id: string) => (event: PointerEvent) => void;
  onClose: () => void;
  onRename: (name: string) => void;
  badgeOf: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  /** The name is a text field. */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  /** The page that a scroll from `page` goes to: its scroll events report no page on the way there. */
  const turningTo = useRef<number | null>(null);
  const selectAll = useRef(false);
  const { ime } = useLauncher().insets;
  useLayer(onClose);
  useLayer(() => setEditing(false), { open: editing });
  // The keyboard closed while the name still had the focus: Back closed it.
  const keyboard = useRef(ime);
  useEffect(() => {
    if (keyboard.current > 0 && ime === 0) {
      setEditing(false);
    }
    keyboard.current = ime;
  }, [ime]);
  useEffect(() => {
    if (!editing) {
      setDraft(name);
    }
  }, [name, editing]);
  useLayoutEffect(() => {
    const input = field.current;
    if (input === null) {
      return;
    }
    if (editing) {
      input.focus();
      input.select();
      // A focus from script alone shows no keyboard in a WebView (PaneView.showKeyboard).
      call({ type: 'showKeyboard' });
    } else if (document.activeElement === input) {
      // Back ended the edit: `editing` is false in this render, so the blur keeps nothing, and the draft resets above.
      input.blur();
    }
  }, [editing]);
  const g = geometry;
  useEffect(() => {
    const element = pagesRef.current;
    if (element === null || Math.round(element.scrollLeft / g.gridW) === page) {
      return;
    }
    turningTo.current = page;
    element.scrollTo({ left: page * g.gridW, behavior: 'smooth' });
  }, [page, g.gridW]);
  const pages = Array.from({ length: Math.max(1, Math.ceil(slots.length / g.perPage)) }, (_, index) => index);
  const commit = () => {
    if (!editing) {
      return;
    }
    const next = draft.trim().slice(0, NAME_LIMIT);
    if (next !== '' && next !== name) {
      onRename(next);
    } else {
      setDraft(name);
    }
    setEditing(false);
  };
  const labelOf = (slot: Slot) => (slot.tile.kind === 'app' ? appName(apps, slot.tile.packageName) : slot.tile.label);
  const dropTile = dropAt === null ? undefined : slots[dropAt]?.tile;
  const drop = dropAt === null || dropTile === undefined ? null : { ...overlaySlotAt(g, dropAt), radius: iconRadius(dropTile, grid.iconShape, g.icon) };
  return (
    <div
      class={`overlay${leaving ? ' leaving' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      style={{
        ...(style.panel === null ? {} : { background: style.panel }),
        ...(style.blur === 0 ? {} : { backdropFilter: `blur(${style.blur}px)`, WebkitBackdropFilter: `blur(${style.blur}px)` }),
      }}
      // A tap outside the field during an edit only ends the edit (the blur keeps the name); the folder stays open.
      onPointerDown={onTap(editing ? () => field.current?.blur() : onClose)}
    >
      {/* One element for the name and the field: it never moves or changes its size when the edit starts. */}
      <input
        ref={field}
        class={`overlay-title${editing ? ' editing' : ''}`}
        style={{ position: 'absolute', top: `${g.titleTop}px` }}
        dir="auto"
        value={editing ? draft : name}
        readOnly={!editing}
        tabIndex={renamable ? 0 : -1}
        maxLength={NAME_LIMIT}
        enterKeyHint="done"
        onPointerDown={event => {
          event.stopPropagation();
          if (renamable && !editing) {
            selectAll.current = true;
            setEditing(true);
          }
        }}
        onClick={event => {
          // The click puts the caret where the finger lifted: the whole name stays selected, ready to type over.
          if (selectAll.current) {
            selectAll.current = false;
            event.currentTarget.select();
          }
        }}
        onInput={event => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
        aria-label={renamable ? `Name: ${name}. Tap to rename` : name}
      />
      {hint !== undefined && (
        <div class="overlay-hint" style={{ position: 'absolute', top: `${g.titleTop + 48}px`, left: `${g.left}px`, width: `${g.gridW}px` }}>
          {hint}
        </div>
      )}
      {note !== undefined && slots.length === 0 && (
        <div class="overlay-note" style={{ position: 'absolute', top: `${g.gridTop}px`, left: `${g.left}px`, width: `${g.gridW}px` }}>
          <div>{note.text}</div>
          {note.action !== undefined && (
            <button class="overlay-note-action" onPointerDown={onTap(note.action.run)}>
              {note.action.label}
            </button>
          )}
        </div>
      )}
      <div
        ref={pagesRef}
        class="overlay-pages"
        style={{ position: 'absolute', overflowY: 'hidden', top: `${g.gridTop}px`, left: `${g.left}px`, width: `${g.gridW}px`, height: `${g.slotH * OVERLAY_ROWS}px` }}
        onScroll={event => {
          const next = Math.round(event.currentTarget.scrollLeft / g.gridW);
          if (turningTo.current !== null) {
            if (next === turningTo.current) {
              turningTo.current = null;
            }
            return;
          }
          if (next !== page) {
            onPage(next);
          }
        }}
      >
        {/* Snap points, one per folder page. The tiles sit above them at fixed places, so a reorder slides. */}
        {pages.map((_, pageIndex) => (
          <div key={pageIndex} class="overlay-page" style={{ width: `${g.gridW}px`, height: '100%' }} />
        ))}
        {drop !== null && (
          <div
            class="drop-slot"
            style={{ transform: `translate3d(${drop.icon.x}px, ${drop.icon.y}px, 0)`, width: `${g.icon}px`, height: `${g.icon}px`, borderRadius: `${drop.radius}px` }}
          />
        )}
        {slots.map((slot, index) => {
          const at = overlaySlotAt(g, index);
          return (
            <div
              key={slot.id}
              class="overlay-slot press"
              role="button"
              tabIndex={0}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate3d(${at.x}px, ${at.y}px, 0)`,
                width: `${g.slotW}px`,
                height: `${g.slotH}px`,
                opacity: slot.id === hidden ? 0 : 1,
              }}
              onPointerDown={pressSlot(slot.id)}
              aria-label={labelOf(slot)}
            >
              <TileIcon tile={slot.tile} apps={apps} size={g.icon} shape={grid.iconShape} privateImages badge={badgeOf(tileApps(slot.tile))} />
              <div class="label" dir="auto">
                {labelOf(slot)}
              </div>
            </div>
          );
        })}
      </div>
      {pages.length > 1 && (
        <div class="overlay-dots" style={{ position: 'absolute', top: `${g.gridTop + g.slotH * OVERLAY_ROWS + 16}px` }}>
          {pages.map((_, index) => (
            <span key={index} class={index === page ? 'on' : ''} />
          ))}
        </div>
      )}
    </div>
  );
}
