/**
 * The add sheet (README R61): the preview card with the site's name, icon, theme colour and a live preview, the
 * warnings, the place, and Add. Every box has its size from the first frame, so nothing moves when the preview comes.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { httpsHost } from '../../../../src/config';
import { TRIGGER_LABELS, type GlobalTrigger } from '../actions';
import { PlaceError, addRequest, defaultCell, freeCells, freeGlobalTriggers, siteSetup, suggestedName, warningText, NAME_LIMIT, type MiniTrigger, type Place } from '../addSite';
import { MINI_SIZES } from '../florbActions';
import type { LauncherData } from '../model';
import { isHttpsAddress, type LauncherState, type MiniSizeName, type SitePreview } from '../protocol';
import { call, onCommand } from '../store';
import { RemoteIcon } from '../ui/TileIcon';
import { Chips, SLIDE_MS } from './parts';

type PlaceKind = Place['kind'];
const PLACE_TABS: ReadonlyArray<{ readonly kind: PlaceKind; readonly label: string }> = [
  { kind: 'map', label: 'On the map' },
  { kind: 'offMap', label: 'Off the map' },
  { kind: 'tile', label: 'Link tile' },
  { kind: 'portal', label: 'Portal' },
];

/** A typed address with https added when it has none: `example.com` → `https://example.com`. Null when it is not one. */
export function typedAddress(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.includes(' ')) {
    return null;
  }
  const url = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  const host = httpsHost(url);
  return isHttpsAddress(url) && host !== null && host.includes('.') ? url : null;
}

export function AddSite({ state, data, initialUrl, onClose, setLayer }: { state: LauncherState; data: LauncherData; initialUrl: string | null; onClose: () => void; setLayer: (run: (() => void) | null) => void }) {
  const [url, setUrl] = useState<string | null>(initialUrl !== null && isHttpsAddress(initialUrl) ? initialUrl : null);
  const [typed, setTyped] = useState('');
  const [preview, setPreview] = useState<SitePreview | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [place, setPlace] = useState<PlaceKind>('map');
  const [cell, setCell] = useState(() => defaultCell(state.panes));
  const [size, setSize] = useState<MiniSizeName>('medium');
  const [trigger, setTrigger] = useState<MiniTrigger | null>(null);
  const [grid, setGrid] = useState<string | null>(() => state.panes.find(pane => pane.x === 0 && pane.y === 0 && pane.kind === 'grid')?.id ?? state.panes.find(pane => pane.kind === 'grid')?.id ?? null);
  const [folder, setFolder] = useState<string | null>(null);
  const [mini, setMini] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  // The preview loads while the sheet slides in: the phone started it with the address already.
  useEffect(() => {
    if (url !== null) {
      call({ type: 'previewSite', url });
    }
  }, [url]);

  useEffect(
    () =>
      onCommand(command => {
        if (command.type === 'sitePreview') {
          setPreview(command.preview);
        } else if (command.type === 'clipboardUrl' && url === null) {
          setTyped(current => (current === '' ? command.url : current));
        }
      }),
    [url],
  );

  // The live preview sits over the frame once the card stands still.
  useLayoutEffect(() => {
    if (url === null) {
      return;
    }
    const placeFrame = () => {
      const box = frame.current?.getBoundingClientRect();
      if (box !== undefined) {
        call({ type: 'previewFrame', bounds: { x: box.x, y: box.y, width: box.width, height: box.height } });
      }
    };
    const timer = setTimeout(placeFrame, SLIDE_MS);
    addEventListener('resize', placeFrame);
    return () => {
      clearTimeout(timer);
      removeEventListener('resize', placeFrame);
    };
  }, [url]);

  // Back from the preview of a typed address goes back to the field.
  useEffect(() => setLayer(url !== null && initialUrl === null ? () => setUrl(null) : null), [url, initialUrl, setLayer]);

  const setup = useMemo(() => (url === null ? null : siteSetup(url, preview)), [url, preview]);
  const shownName = name ?? (url === null ? '' : suggestedName(url, preview));
  const current = preview?.url === url ? preview : null;
  const icon = current?.icon ?? null;
  const existing = current?.existing ?? [];
  const cells = useMemo(() => freeCells(state.panes), [state.panes]);
  const grids = state.panes.filter(pane => pane.kind === 'grid' && pane.sameOrigin);
  const folders = grid === null ? [] : (data.panes[grid]?.items ?? []).filter(item => item.tile.kind === 'folder');
  const globals = freeGlobalTriggers(data);
  const homeApps = grid === null ? [] : (data.panes[grid]?.items ?? []).filter(item => item.tile.kind === 'app').slice(0, 12);
  const appName = (packageName: string) => state.apps.find(app => app.packageName === packageName)?.label ?? packageName;

  const add = () => {
    if (setup === null || adding) {
      return;
    }
    const where: Place =
      place === 'map'
        ? { kind: 'map', at: cell }
        : place === 'offMap'
          ? { kind: 'offMap', size, trigger }
          : place === 'portal'
            ? { kind: 'portal', paneId: grid ?? '' }
            : { kind: 'tile', paneId: grid ?? '', folderId: folder, mini: mini ? size : null };
    try {
      if ((where.kind === 'tile' || where.kind === 'portal') && grid === null) {
        throw new PlaceError('The map has no app grid for a tile.');
      }
      if (where.kind === 'map' && !cells.some(free => free.x === cell.x && free.y === cell.y)) {
        throw new PlaceError('Pick an empty cell next to a pane.');
      }
      const request = addRequest({ setup, name: shownName, icon }, where, data);
      setAdding(true);
      setProblem(null);
      call({ type: 'previewFrame', bounds: { x: 0, y: 0, width: 0, height: 0 } });
      call(request).then(() => setAdding(false));
    } catch (error) {
      if (error instanceof PlaceError) {
        setProblem(error.message);
        return;
      }
      throw error;
    }
  };

  if (url === null) {
    const address = typedAddress(typed);
    return (
      <div class="fsheet-body">
        <h2>Add a site to Florb</h2>
        <form
          class="fsheet-url"
          onSubmit={event => {
            event.preventDefault();
            if (address !== null) {
              setPreview(null);
              setName(null);
              setUrl(address);
            }
          }}
        >
          <input
            class="fsheet-input"
            type="text"
            inputMode="url"
            autoCapitalize="off"
            spellcheck={false}
            placeholder="example.com"
            value={typed}
            autoFocus
            onInput={event => setTyped(event.currentTarget.value)}
            onFocus={() => call({ type: 'showKeyboard' })}
          />
          <button class="fsheet-primary" type="submit" disabled={address === null}>
            Preview
          </button>
        </form>
      </div>
    );
  }

  const host = httpsHost(setup?.url ?? url) ?? '';
  const warning = existing.length > 0 ? null : (setup?.warnings[0] ?? null);
  return (
    <div class="fsheet-body">
      <div class="fsheet-preview">
        <div class="fsheet-frame" ref={frame} style={{ borderTopColor: current?.themeColor ?? 'transparent' }}>
          {current?.done !== true && <div class="fsheet-shimmer" />}
        </div>
        <div class="fsheet-site">
          <div class="fsheet-site-head">
            <RemoteIcon src={icon ?? undefined} letter={(shownName[0] ?? '?').toUpperCase()} size={48} />
            <input class="fsheet-name" aria-label="Name" value={shownName} maxLength={NAME_LIMIT} onInput={event => setName(event.currentTarget.value)} />
          </div>
          <div class="fsheet-host">{host}</div>
          <div class={`fsheet-status${warning !== null || existing.length > 0 ? ' warn' : ''}`}>
            {existing.length > 0 ? (
              <>
                <span>{existing[0].label} is a pane already.</span>
                <button class="fsheet-link" onClick={() => call({ type: 'runFlorbAction', uri: existingUri(existing[0], state) })}>
                  Go there
                </button>
              </>
            ) : warning !== null ? (
              warningText(warning)
            ) : current?.done === true ? (
              'Ready. Sign-ins stay in the pane.'
            ) : (
              'Loading the page…'
            )}
          </div>
        </div>
      </div>

      <div class="fsheet-tabs" role="tablist">
        {PLACE_TABS.map(tab => (
          <button key={tab.kind} role="tab" aria-selected={place === tab.kind} class={place === tab.kind ? 'on' : ''} onClick={() => setPlace(tab.kind)}>
            {tab.label}
          </button>
        ))}
      </div>

      <div class="fsheet-place">
        {place === 'map' && <MapPicker state={state} cells={cells} cell={cell} onPick={setCell} />}
        {place === 'offMap' && (
          <>
            <Chips label="Size" options={MINI_SIZES.map(entry => ({ key: entry.name, label: entry.label }))} value={size} onPick={setSize} />
            <Chips
              label="Open it with"
              options={[
                { key: 'none', label: 'No gesture' },
                ...globals.map(gesture => ({ key: `global:${gesture}`, label: TRIGGER_LABELS[gesture] })),
                ...homeApps.map(item => ({ key: `item:${item.id}`, label: `Swipe up on ${item.tile.kind === 'app' ? appName(item.tile.packageName) : ''}` })),
              ]}
              value={trigger === null ? 'none' : trigger.kind === 'global' ? `global:${trigger.trigger}` : `item:${trigger.itemId}`}
              onPick={key => setTrigger(triggerOf(key, grid))}
            />
            <p class="fsheet-note">An off-map pane opens only as a mini pane: by this gesture, or by any action that names it.</p>
          </>
        )}
        {place === 'portal' && (
          <>
            {grids.length > 1 && <Chips label="Grid" options={grids.map(pane => ({ key: pane.id, label: pane.label }))} value={grid ?? ''} onPick={setGrid} />}
            <p class="fsheet-note">The site shows on the grid in a box of 4 × 2 cells at the first free place, and takes taps and scrolls. Long-press it to move or resize it.</p>
          </>
        )}
        {place === 'tile' && (
          <>
            {grids.length > 1 && <Chips label="Grid" options={grids.map(pane => ({ key: pane.id, label: pane.label }))} value={grid ?? ''} onPick={key => {
                  setGrid(key);
                  setFolder(null);
                }} />}
            <Chips label="Where" options={[{ key: '', label: 'On the grid' }, ...folders.map(item => ({ key: item.id, label: item.tile.kind === 'folder' ? item.tile.name : '' }))]} value={folder ?? ''} onPick={key => setFolder(key === '' ? null : key)} />
            <Chips
              label="A tap opens it"
              options={[
                { key: 'browser', label: 'In the browser' },
                { key: 'mini', label: 'In Florb as a mini pane' },
              ]}
              value={mini ? 'mini' : 'browser'}
              onPick={key => setMini(key === 'mini')}
            />
            {mini && <Chips label="Size" options={MINI_SIZES.map(option => ({ key: option.name, label: option.label }))} value={size} onPick={setSize} />}
          </>
        )}
      </div>

      <div class="fsheet-problem" role="alert">
        {problem}
      </div>
      <button class="fsheet-primary wide" disabled={adding || shownName.trim() === ''} onClick={add}>
        {place === 'map' ? 'Add to the map' : place === 'offMap' ? 'Add off the map' : place === 'portal' ? 'Add the portal' : 'Add the tile'}
      </button>
      <button class="fsheet-secondary wide" onClick={onClose}>
        Cancel
      </button>
    </div>
  );

  function triggerOf(key: string, paneId: string | null): MiniTrigger | null {
    if (key.startsWith('global:')) {
      return { kind: 'global', trigger: key.slice('global:'.length) as GlobalTrigger };
    }
    if (key.startsWith('item:') && paneId !== null) {
      return { kind: 'item', paneId, itemId: key.slice('item:'.length), trigger: 'swipeUp' };
    }
    return null;
  }
}

/** Where an existing pane is: its cell, or a mini pane for an off-map pane. */
function existingUri(pane: SitePreview['existing'][number], state: LauncherState): string {
  const cell = state.panes.find(other => other.id === pane.id);
  return cell === undefined ? `florb://action/miniPane?pane=${encodeURIComponent(pane.id)}&size=large` : `florb://action/pane?x=${cell.x}&y=${cell.y}`;
}

/** A small map of the panes: the empty cells next to a pane are the ones that a tap picks. */
function MapPicker({ state, cells, cell, onPick }: { state: LauncherState; cells: ReadonlyArray<{ x: number; y: number }>; cell: { x: number; y: number }; onPick: (cell: { x: number; y: number }) => void }) {
  const all = [...state.panes.map(pane => ({ x: pane.x, y: pane.y })), ...cells];
  const xs = all.map(at => at.x);
  const ys = all.map(at => at.y);
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rows = [];
  // y grows up: the top row first.
  for (let y = top; y >= bottom; y--) {
    const row = [];
    for (let x = left; x <= right; x++) {
      const pane = state.panes.find(other => other.x === x && other.y === y);
      const free = cells.some(other => other.x === x && other.y === y);
      const picked = cell.x === x && cell.y === y;
      row.push(
        pane !== undefined ? (
          <div key={x} class={`fsheet-cell pane${x === 0 && y === 0 ? ' home' : ''}`} title={pane.label}>
            {pane.label.slice(0, 1).toUpperCase()}
          </div>
        ) : free ? (
          <button key={x} class={`fsheet-cell free${picked ? ' on' : ''}`} aria-label={`Cell ${x}, ${y}`} aria-pressed={picked} onClick={() => onPick({ x, y })}>
            {picked ? '+' : ''}
          </button>
        ) : (
          <div key={x} class="fsheet-cell" />
        ),
      );
    }
    rows.push(
      <div key={y} class="fsheet-map-row">
        {row}
      </div>,
    );
  }
  return <div class="fsheet-map">{rows}</div>;
}
