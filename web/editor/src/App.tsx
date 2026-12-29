/** The layout editor page: the page map, the selected pane, its panels, and the save and sync controls (RC13 to RC17). */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { InvalidConfigError, PAGE_DOTS_HOLD_MS, isAndroidWidgetPane, isHomePane, isWidgetPane, launcherPaneKind, validateConfig, type Config, type PaneSpec, type PageDots } from '../../../src/config';
import { packagesOn, removeItem, tileApps } from '../../launcher/src/grid';
import { GRID_LIMITS, KEYS, toJson, type LauncherData } from '../../launcher/src/model';
import type { WidgetsUpload } from '../../../src/remote/protocol';
import { Icon } from '../../launcher/src/ui/Icon';
import { WidgetFrame } from '../../launcher/src/ui/WidgetFrame';
import { widgetFrameSrc } from '../../launcher/src/widget';
import { CanvasEditor } from './CanvasEditor';
import { GridEditor, type Selection } from './GridEditor';
import { FocusPanel } from './FocusPanel';
import { GridSettingsPanel, TilePanel } from './GridPanels';
import { HistoryPanel } from './HistoryPanel';
import { packNote, useAppEntries, usePack } from './icons';
import { isStored } from './draftStore';
import { launcherData, setGridPane, setLauncherKeys, type Edit } from './layout';
import { paneLabel, type Apps } from './names';
import { PaneForm } from './PaneForm';
import { WidgetGridEditor } from './WidgetGridEditor';
import { PaneMap, paneKind } from './PaneMap';
import { SearchSettingsPanel } from './SearchSettingsPanel';
import { useSession, type Draft } from './session';
import { ago, Button, Dialog, Sticker, Stepper, Switch, TooltipLayer } from './ui';

type Tab = 'tile' | 'grid' | 'pane';

/** Without its live socket, the phone syncs every 60 s while the launcher is in front (RC5). */
const PHONE_FRESH_MS = 2 * 60_000;

function typingIn(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

export function App() {
  const { session, notices, ...api } = useSession();
  return (
    <>
      <TooltipLayer />
      {session.kind === 'ready' ? (
        <Editor draft={session.draft} {...api} />
      ) : (
        <main class="center-message">
          <div class="card message">
            <h1>Florb layout editor</h1>
            {session.kind === 'loading' && <p>Loading the layout from the sync server…</p>}
            {session.kind === 'signed-out' && (
              <>
                <p>The sign-in ended.</p>
                <SignInButton />
              </>
            )}
            {session.kind === 'empty' && <p>The sync server has no layout yet. On the phone, open Settings &gt; Remote control and turn it on. This page checks again every few seconds.</p>}
            {session.kind === 'failed' && <div class="banner error">{session.message}</div>}
          </div>
        </main>
      )}
      <div class="notices" aria-live="polite">
        {notices.map(notice => (
          <div key={notice.id} class={`card notice ${notice.tone}`}>
            {notice.text}
          </div>
        ))}
      </div>
    </>
  );
}

/** A reload: Access asks for the sign-in, then sends the browser back here. The draft waits in the browser (RC27). */
function SignInButton() {
  return (
    <Button primary tip="Reload the page. Access asks for the sign-in first. Your edits come back after it." onClick={() => window.location.reload()}>
      Sign in again
    </Button>
  );
}

type SessionApi = Omit<ReturnType<typeof useSession>, 'session' | 'notices'>;

function Editor({ draft, status, apps: installedApps, widgets, saving, checkedAt, live, signedOut, notify, edit, undo, redo, reload, keep, save }: SessionApi & { draft: Draft }) {
  const config = draft.config;
  const home = config.panes.find(isHomePane) ?? config.panes[0];
  const [selectedPaneId, setSelectedPaneId] = useState(home.id);
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<Tab>('tile');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const pane: PaneSpec = config.panes.find(candidate => candidate.id === selectedPaneId) ?? home;
  const kind = paneKind(pane);
  const data = launcherData(config);
  const { editedAt } = draft;
  const dirty = editedAt !== null;

  const problem = useMemo(() => {
    try {
      validateConfig(config);
      return null;
    } catch (error) {
      if (error instanceof InvalidConfigError) {
        return error.message;
      }
      throw error;
    }
  }, [config]);

  const placed = useMemo(() => {
    if (data.kind !== 'ok') {
      return [];
    }
    return [...new Set([...Object.values(data.data.panes).flatMap(gridPane => [...packagesOn(gridPane.items)]), ...data.data.dock.flatMap(entry => tileApps(entry.tile))])];
  }, [data]);
  const pack = usePack(config.settings);
  const apps = useAppEntries(installedApps, placed, config.settings, pack);
  const installed = useMemo(
    () => [...installedApps].sort((a, b) => (apps.get(a.packageName)?.label ?? a.label).localeCompare(apps.get(b.packageName)?.label ?? b.label)).map(app => app.packageName),
    [installedApps, apps],
  );

  const selectPane = useCallback((paneId: string) => {
    setSelectedPaneId(paneId);
    setSelection(null);
  }, []);

  const selectTile = useCallback((next: Selection) => {
    setSelection(next);
    if (next !== null) {
      setTab('tile');
    }
  }, []);

  const saveNow = useRef(save);
  saveNow.current = problem === null ? save : async () => undefined;

  // The handler of the selection on the screen, also for a key that comes before the next paint.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        // A field commits its text when it loses the focus. The save then runs after the render with that edit.
        const field = document.activeElement as HTMLElement | null;
        field?.blur();
        field?.focus();
        window.setTimeout(() => saveNow.current(), 0);
      } else if (typingIn(event.target) || (event.target instanceof Element && event.target.closest('dialog') !== null)) {
        return;
      } else if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        (event.shiftKey ? redo : undo)();
      } else if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selection !== null && data.kind === 'ok') {
        event.preventDefault();
        const items = data.data.panes[pane.id]?.items ?? [];
        const { dock } = data.data;
        edit(current => (selection.kind === 'item' ? setGridPane(current, pane.id, removeItem(items, selection.id)) : setGridPane(current, pane.id, items, dock.filter(entry => entry.id !== selection.entryId))));
        setSelection(null);
      } else if (event.key === 'Escape') {
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, edit, selection, data, pane.id]);

  // The draft survives a closed page (RC27). Ask only when the browser could not store it, or another tab took its place.
  useEffect(() => {
    if (editedAt === null) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => !isStored(editedAt) && event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editedAt]);

  const now = checkedAt ?? Date.now();
  const phoneSeen = status?.lastSeen.phone ?? null;
  const phoneLive = status?.live.includes('phone') === true;
  const phoneTone = phoneLive ? 'ok' : phoneSeen === null ? 'other' : now - phoneSeen < PHONE_FRESH_MS ? 'ok' : 'wait';
  const note = packNote(pack);
  const tabs: ReadonlyArray<{ value: Tab; text: string; tip: string }> =
    kind === 'grid'
      ? [
          { value: 'tile', text: 'Tile', tip: 'The selected tile or dock app.' },
          { value: 'grid', text: 'Grid', tip: 'Settings of every app grid: size, icons, dock.' },
          { value: 'pane', text: 'Pane', tip: 'This pane: name and place on the map.' },
        ]
      : [{ value: 'pane', text: 'Pane', tip: 'This pane: name, address and flags.' }];
  const activeTab = kind === 'grid' ? tab : 'pane';
  const map = (
    <>
      <section class="card map-card">
        <div class="section-label">Page map</div>
        <PaneMap config={config} selectedId={pane.id} onSelect={selectPane} edit={edit} notify={notify} />
        <p class="muted small">Swipe along a row or a column on the phone. Drag a pane to move it; drop it on a pane to swap the two. Drag a pane to Off the map, or back to a cell.</p>
        <PageDotsSettings dots={config.settings.pageDots} edit={edit} />
      </section>
      {data.kind === 'ok' && <FocusPanel config={config} data={data.data} apps={apps} installed={installed} edit={edit} notify={notify} />}
    </>
  );

  return (
    <div class="page">
      <header class="topbar">
        <h1>Florb layout</h1>
        <div class="facts">
          <Sticker tone="info" tip={`The server version that this draft started from: revision ${draft.base.revision}, saved by ${draft.base.by}.`} tilt={-2}>
            r{draft.base.revision}
          </Sticker>
          <Sticker tone={phoneTone} tip="Live: the launcher is in front, and takes a save at once. Else the last time that the phone was in touch with the sync server. The phone sends its own changes 3 s after a change." tilt={2}>
            {phoneLive ? 'Phone live' : `Phone ${ago(phoneSeen, now)}`}
          </Sticker>
          <Sticker tone={dirty ? 'wait' : 'ok'} tip={dirty ? 'You have edits that are not on the server yet. Save sends them (Ctrl+S or ⌘S).' : 'The draft is the same as the server version.'} tilt={-1.5}>
            {dirty ? 'Unsaved' : 'Saved'}
          </Sticker>
          <span class="muted small" data-tip={live ? 'The server tells this page about each change at once.' : 'The live connection to the server is down. The page tries again, and asks the server for changes on each try.'}>
            {signedOut ? 'signed out' : live ? 'live' : `reconnecting · checked ${ago(checkedAt, Date.now())}`}
            {status !== null && ` · ${status.identity}`}
          </span>
        </div>
        <div class="button-row">
          <Button tip="Undo the last edit (Ctrl+Z or ⌘Z)." disabled={draft.undo.length === 0} onClick={undo}>
            Undo
          </Button>
          <Button tip="Redo the edit that you undid (Ctrl+Shift+Z or ⌘⇧Z)." disabled={draft.redo.length === 0} onClick={redo}>
            Redo
          </Button>
          <Button tip="The versions that the server kept. Restore one into the editor." onClick={() => setHistoryOpen(true)}>
            History
          </Button>
          <Button tip="Sources, order, rows, contacts, web engine, recent results, apps for actions and swipe actions of search (R64)." onClick={() => setSearchOpen(true)}>
            Search settings
          </Button>
          <Button primary tip={problem === null ? 'Send the draft to the sync server (Ctrl+S or ⌘S).' : `The layout has a problem: ${problem}`} disabled={!dirty || saving || signedOut || problem !== null} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </header>

      {signedOut && (
        <div class="banner warn">
          <span>The sign-in ended. {dirty ? 'Your edits stay in this browser: sign in, then save.' : 'Sign in to save and to see changes.'}</span>
          <SignInButton />
        </div>
      )}
      {draft.incoming !== null && (
        <div class="banner warn">
          <span>
            {draft.lost
              ? `Your save lost: the server has a newer edit, revision ${draft.incoming.revision} by ${draft.incoming.by}. Your version is in the history.`
              : `The layout changed on the server while you edited: revision ${draft.incoming.revision} by ${draft.incoming.by}, ${ago(draft.incoming.savedAt, now)}.`}
          </span>
          <span class="button-row">
            <Button tip="Drop your edits and load the server version. Undo brings your edits back." onClick={reload}>
              Reload
            </Button>
            <Button primary tip="Keep your edits. The next save replaces the server version, and the server keeps that version in the history." onClick={keep}>
              Keep my edit
            </Button>
          </span>
        </div>
      )}
      {problem !== null && <div class="banner error">The server would refuse this layout: {problem}</div>}
      {data.kind === 'broken' && <div class="banner error">The launcher data is broken, so the grids cannot open: {data.message}</div>}
      {note !== null && <div class="banner info">{note}</div>}

      <main class="workspace">
        {kind === 'canvas' && data.kind === 'ok' ? (
          <div class="pane-view">
            <div class="side-column">{map}</div>
            <CanvasEditor paneId={pane.id} label={pane.label} data={data.data} apps={apps} installed={installed} panes={config.panes} edit={edit} />
          </div>
        ) : kind === 'grid' && data.kind === 'ok' ? (
          <GridEditor side={map} panes={config.panes} pageDots={config.settings.pageDots} paneId={pane.id} data={data.data} apps={apps} installed={installed} selection={selection} onSelect={selectTile} edit={edit} notify={notify} />
        ) : (
          <div class="pane-view">
            <div class="side-column">{map}</div>
            <PaneSummary config={config} pane={pane} data={data.kind === 'ok' ? data.data : null} apps={apps} installed={installed} widgets={widgets} edit={edit} />
          </div>
        )}

        <aside class="card inspector">
          <div class="inspector-head">
            <h2>{paneLabel(pane)}</h2>
            <div class="seg" role="tablist">
              {tabs.map(entry => (
                <button key={entry.value} type="button" role="tab" aria-selected={activeTab === entry.value} data-tip={entry.tip} onClick={() => setTab(entry.value)}>
                  {entry.text}
                </button>
              ))}
            </div>
          </div>
          {activeTab === 'tile' && data.kind === 'ok' && <TilePanel paneId={pane.id} panes={config.panes} data={data.data} selection={selection} apps={apps} edit={edit} onSelect={setSelection} />}
          {activeTab === 'grid' && data.kind === 'ok' && <GridSettingsPanel data={data.data} edit={edit} />}
          {activeTab === 'pane' && (
            <>
              <PaneForm config={config} pane={pane} edit={edit} onRemoved={() => selectPane(home.id)} />
              {kind === 'drawer' && data.kind === 'ok' && <DrawerSettings data={data.data} edit={edit} />}
            </>
          )}
        </aside>
      </main>

      {searchOpen && (
        <Dialog title="Search settings" onClose={() => setSearchOpen(false)}>
          <SearchSettingsPanel config={config} apps={apps} installed={installed} edit={edit} />
        </Dialog>
      )}
      {historyOpen && (
        <HistoryPanel
          revision={draft.base.revision}
          onClose={() => setHistoryOpen(false)}
          onRestore={(kept, restored) => {
            edit(() => restored);
            setHistoryOpen(false);
            notify(`Revision ${kept.revision} is in the editor now. Save writes it to the server.`);
          }}
        />
      )}
    </div>
  );
}

/** `settings.pageDots`, as in phone Settings > Page dots (R30). */
function PageDotsSettings({ dots, edit }: { dots: PageDots; edit: Edit }) {
  const set = (next: PageDots) => edit(config => ({ ...config, settings: { ...config.settings, pageDots: next } }));
  return (
    <div class="panel-body">
      <Switch
        label="Page dots"
        tip="A small map of the panes at the bottom of every pane. Without dots, the panes also get the space of the dots bar."
        checked={dots.shown}
        onChange={shown => set({ ...dots, shown })}
      />
      <Stepper
        label="Hold before the map grows (ms)"
        tip="How long a finger holds the dots before they grow into the quick map."
        value={dots.holdMs}
        min={PAGE_DOTS_HOLD_MS[0]}
        max={PAGE_DOTS_HOLD_MS[1]}
        step={100}
        onChange={holdMs => set({ ...dots, holdMs })}
      />
    </div>
  );
}

function DrawerSettings({ data, edit }: { data: LauncherData; edit: Edit }) {
  const [low, high] = GRID_LIMITS.drawerColumns;
  return (
    <div class="panel-body">
      <Stepper
        label="App list columns"
        tip="Columns of the app list. Every app list pane uses this setting."
        value={data.drawer.columns}
        min={low}
        max={high}
        onChange={columns => edit(config => setLauncherKeys(config, { [KEYS.drawer]: toJson({ ...data.drawer, columns }) }))}
      />
    </div>
  );
}

/** The middle of the page for a pane that is not an app grid: what the phone shows there. */
function PaneSummary({
  config,
  pane,
  data,
  apps,
  installed,
  widgets,
  edit,
}: {
  config: Config;
  pane: PaneSpec;
  data: LauncherData | null;
  apps: Apps;
  installed: ReadonlyArray<string>;
  widgets: WidgetsUpload | null;
  edit: Edit;
}) {
  if (launcherPaneKind(pane) === 'drawer' && data !== null) {
    const shown = installed.filter(name => apps.get(name)?.hidden !== true);
    return (
      <div class="card summary">
        <div class="section-label">App list · {shown.length} apps</div>
        <div class="drawer-preview" style={{ gridTemplateColumns: `repeat(${data.drawer.columns}, 1fr)` }}>
          {shown.map(name => (
            <div key={name} class="drawer-app" data-tip={name}>
              <Icon app={apps.get(name)} size={40} shape={data.grid.iconShape} />
              <span class="small">{apps.get(name)?.label ?? name}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (launcherPaneKind(pane) === 'grid') {
    return <div class="card summary">The launcher data is broken, so this grid cannot open. See the message above.</div>;
  }
  if (isWidgetPane(pane)) {
    return (
      <div class="card summary">
        <div class="section-label">Widget pane · {pane.label}</div>
        <div class="widget-phone">
          <WidgetFrame src={widgetFrameSrc(pane.widget)} title={pane.label} />
        </div>
        <p class="muted small">The phone shows it on the wallpaper, between the bars, with the same limits: no bridge, no data, no network outside its hosts.</p>
      </div>
    );
  }
  if (isAndroidWidgetPane(pane)) {
    return <WidgetGridEditor pane={pane} widgets={widgets} edit={edit} />;
  }
  if (launcherPaneKind(pane) === 'search') {
    return (
      <div class="card summary">
        <div class="section-label">Search pane</div>
        <p>Apps, shortcuts, sums, units, contacts (with permission on the phone), the web, and the search providers of launcher panes. Enter opens the first result.</p>
        <SearchSettingsPanel config={config} apps={apps} installed={installed} edit={edit} />
      </div>
    );
  }
  return (
    <div class="card summary">
      <div class="section-label">Website pane</div>
      <h2>{pane.label}</h2>
      <p>
        <code>{pane.url}</code>
      </p>
      <div class="facts">
        {pane.launcher && (
          <Sticker tone="accent" tip="This site gets the launcher bridge: the installed apps, launching apps and its own data in the layout." tilt={-2}>
            Launcher
          </Sticker>
        )}
        {pane.desktopMode && (
          <Sticker tone="info" tip="The pane asks the site for its desktop layout." tilt={2}>
            Desktop site
          </Sticker>
        )}
        <span class="muted small">{pane.appHosts.length === 1 ? '1 host loads' : `${pane.appHosts.length} hosts load`} in the pane</span>
      </div>
      <p class="muted small">Sites usually refuse to load inside another page, so the editor shows no preview. Edit the pane on the right.</p>
    </div>
  );
}
