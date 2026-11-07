/**
 * Search (README R34): the search pane, and the same panel over a grid or the app list (the `search` action).
 *
 * The sources that the page knows at once (searchSources.ts: the calculator, units, apps, shortcuts, web search) show in
 * the same frame as the key press. Contacts and the search providers of launcher panes answer later; their rows go
 * after all others, so a late answer never moves a row that shows.
 *
 * With an empty query, the panel shows the recent results (README R45, searchRecents.ts) in rows of the same shape, so
 * the first typed letter moves no row. Every row has an icon box of the same size from the first paint (README R46).
 * A long press opens a menu: Add to Home (README R47), the app's own entries, and for recent results Remove and Clear.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addToHome, appEntries, launch, useApps } from '../data';
import type { LauncherData } from '../model';
import { press } from '../press';
import { parseAppShortcuts, parseContacts, parseQueryId, type AppShortcut, type Contact, type LauncherState, type ProviderItem } from '../protocol';
import { forget, parseRecentResults, recentOf, remember, resultOf, RECENT_RESULTS_KEY, type RecentResult } from '../searchRecents';
import { SEARCH_LIMITS, localResults, stillMatching, tileOf, type SearchResult } from '../searchSources';
import { call, notify, onProviderResults } from '../store';
import { Icon } from './Icon';
import { Menu, type MenuEntry, type MenuRequest } from './Menu';
import { ContactIcon, GlyphIcon, RemoteIcon, ShortcutIcon } from './TileIcon';

type Answer<T> = { readonly query: string; readonly rows: ReadonlyArray<T> };
type ProviderAnswer = Answer<ProviderItem> & { readonly name: string; readonly icon?: string };

/** The stored recent results. A list that does not parse goes away with a notice: search works on without it. */
function readRecents(): RecentResult[] {
  const raw = localStorage.getItem(RECENT_RESULTS_KEY);
  if (raw === null) {
    return [];
  }
  try {
    return parseRecentResults(JSON.parse(raw));
  } catch (problem) {
    if (problem instanceof SyntaxError || problem instanceof TypeError) {
      localStorage.removeItem(RECENT_RESULTS_KEY);
      notify(`The recent results were broken and are gone: ${problem.message}`);
      return [];
    }
    throw problem;
  }
}

/** The recent results, and a change that starts from the stored list, so a change of another pane stays. */
function useRecents(): readonly [ReadonlyArray<RecentResult>, (change: (list: ReadonlyArray<RecentResult>) => RecentResult[]) => void] {
  const [list, setList] = useState<ReadonlyArray<RecentResult>>(readRecents);
  useEffect(() => {
    // Another pane of the launcher origin (a grid's search, the search pane) changed the list.
    const onStorage = (event: StorageEvent) => {
      if (event.key === RECENT_RESULTS_KEY || event.key === null) {
        setList(readRecents());
      }
    };
    addEventListener('storage', onStorage);
    return () => removeEventListener('storage', onStorage);
  }, []);
  const update = (change: (list: ReadonlyArray<RecentResult>) => RecentResult[]) => {
    const next = change(readRecents());
    localStorage.setItem(RECENT_RESULTS_KEY, JSON.stringify(next));
    setList(next);
  };
  return [list, update] as const;
}

function rectOf(element: Element): MenuRequest['anchor'] {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/**
 * The shortcuts of every app, once per panel. Null until they came, at most `SHORTCUTS_WAIT_MS`: the results wait for
 * them, so they never push the web search row down a moment later.
 */
const SHORTCUTS_WAIT_MS = 250;

function useAllShortcuts(): ReadonlyArray<AppShortcut> | null {
  const [shortcuts, setShortcuts] = useState<ReadonlyArray<AppShortcut> | null>(null);
  useEffect(() => {
    let done = false;
    const finish = (value: ReadonlyArray<AppShortcut>) => {
      if (!done) {
        done = true;
        setShortcuts(value);
      }
    };
    call({ type: 'allShortcuts' }).then(value => finish(value === null ? [] : parseAppShortcuts(value)));
    const timer = setTimeout(() => finish([]), SHORTCUTS_WAIT_MS);
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, []);
  return shortcuts;
}

/** Contacts that match `query`, while the person allowed them. Rows of an older query stay while they still fit. */
function useContacts(query: string, access: boolean): ReadonlyArray<Contact> {
  const [answer, setAnswer] = useState<Answer<Contact>>({ query: '', rows: [] });
  useEffect(() => {
    const text = query.trim();
    if (!access || text === '') {
      return;
    }
    let live = true;
    call({ type: 'searchContacts', query: text }).then(value => {
      if (live && value !== null) {
        setAnswer({ query: text, rows: parseContacts(value).slice(0, SEARCH_LIMITS.contacts) });
      }
    });
    return () => {
      live = false;
    };
  }, [query, access]);
  if (!access) {
    return [];
  }
  return answer.query === query.trim() ? answer.rows : stillMatching(answer.rows, query, contact => contact.name);
}

/** The answers of search providers, by pane id. Answers to an older query stay while their rows still fit. */
function useProviders(query: string): ReadonlyArray<readonly [string, ProviderAnswer]> {
  const [answers, setAnswers] = useState<ReadonlyMap<string, ProviderAnswer>>(new Map());
  const asked = useRef<{ queryId: number; query: string } | null>(null);
  useEffect(
    () =>
      onProviderResults(event => {
        const current = asked.current;
        if (current === null || event.queryId !== current.queryId) {
          return;
        }
        setAnswers(before =>
          new Map(before).set(event.paneId, {
            query: current.query,
            name: event.name,
            ...(event.icon === undefined ? {} : { icon: event.icon }),
            rows: event.items.slice(0, SEARCH_LIMITS.providerItems),
          }),
        );
      }),
    [],
  );
  useEffect(() => {
    const text = query.trim();
    asked.current = null;
    if (text === '') {
      return;
    }
    let live = true;
    call({ type: 'askProviders', query: text }).then(value => {
      if (live && value !== null) {
        asked.current = { queryId: parseQueryId(value), query: text };
      }
    });
    return () => {
      live = false;
    };
  }, [query]);
  const text = query.trim();
  return [...answers]
    .map(([paneId, answer]) => [paneId, answer.query === text ? answer : { ...answer, rows: stillMatching(answer.rows, query, item => item.title) }] as const)
    .filter(([, answer]) => answer.rows.length > 0)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
}

export function SearchPanel({
  state,
  data,
  overlay,
  onDone,
  onQuery,
}: {
  state: LauncherState;
  data: LauncherData;
  /** Over a grid or the app list, with a scrim and ✕. Else the whole pane. */
  overlay: boolean;
  /** The person opened a result or closed the overlay. */
  onDone: () => void;
  /** Called with true while the panel has something that Back closes (a query or a menu), and false again. */
  onQuery?: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shortcuts = useAllShortcuts();
  const contacts = useContacts(query, state.contactsAccess);
  const providers = useProviders(query);
  const [recents, updateRecents] = useRecents();
  const apps = useApps(state.apps);
  const typed = query !== '';
  const layered = typed || menu !== null;
  // The newest callback, without a new call on every render of the parent.
  const onQueryNow = useRef(onQuery);
  onQueryNow.current = onQuery;
  useEffect(() => onQueryNow.current?.(layered), [layered]);

  // An overlay takes the keyboard at once; a search pane when it comes on screen.
  useLayoutEffect(() => {
    if (overlay || state.visible) {
      input.current?.focus();
      call({ type: 'showKeyboard' });
    } else {
      input.current?.blur();
    }
  }, [overlay, state.visible]);

  const results = useMemo((): ReadonlyArray<SearchResult> => {
    if (shortcuts === null) {
      return [];
    }
    return [
      ...localResults(query, state.apps, shortcuts),
      ...contacts.map((contact): SearchResult => ({ kind: 'contact', key: `contact:${contact.key}`, contact })),
      ...providers.flatMap(([paneId, answer]) =>
        answer.rows.map(
          (item): SearchResult => ({
            kind: 'provider',
            key: `provider:${paneId}/${item.id}`,
            paneId,
            providerName: answer.name,
            ...(answer.icon === undefined ? {} : { providerIcon: answer.icon }),
            item,
          }),
        ),
      ),
    ];
  }, [query, state.apps, shortcuts, contacts, providers]);

  // Entries whose app is gone do not show; they stay stored until they fall off the end.
  const recentRows = useMemo(() => recents.flatMap(recent => resultOf(recent, apps) ?? []), [recents, apps]);

  const finish = () => {
    setQuery('');
    input.current?.blur();
    onDone();
  };

  const open = (result: SearchResult, element: Element | null) => {
    switch (result.kind) {
      case 'calc':
      case 'convert':
        navigator.clipboard.writeText(result.value).then(
          () => notify(`Copied ${result.value}`),
          () => notify('The clipboard refused the copy'),
        );
        return;
      case 'app':
        launch(data, result.app.packageName, element);
        break;
      case 'shortcut':
        call({ type: 'startShortcut', packageName: result.shortcut.packageName, shortcutId: result.shortcut.id });
        break;
      case 'web':
        call({ type: 'webSearch', query: result.query });
        break;
      case 'contact':
        call({ type: 'openContact', key: result.contact.key });
        break;
      case 'provider':
        call({ type: 'openProviderItem', paneId: result.paneId, itemId: result.item.id });
        break;
      default:
        throw new TypeError(`No way to open ${JSON.stringify(result satisfies never)}`);
    }
    const recent = recentOf(result);
    if (recent !== null) {
      updateRecents(list => remember(list, recent));
    }
    finish();
  };

  /** The menu of a long press on a row, or null when the row has no entries (a sum or a unit). */
  const rowMenu = (result: SearchResult, element: Element, recent: boolean): MenuRequest | null => {
    const tile = tileOf(result);
    const entries: MenuEntry[] = [
      ...(tile === null ? [] : [{ label: 'Add to Home', icon: 'home' as const, run: () => addToHome(state, data, tile) }]),
      ...(result.kind === 'app' ? appEntries(result.app.packageName) : []),
      ...(recent
        ? [
            { label: 'Remove from recent', icon: 'remove' as const, run: () => updateRecents(list => forget(list, result.key)) },
            { label: 'Clear all recent', icon: 'recents' as const, danger: true, run: () => updateRecents(() => []) },
          ]
        : []),
    ];
    if (entries.length === 0) {
      return null;
    }
    return { anchor: rectOf(element), title: titleOf(result), entries, ...(result.kind === 'app' ? { shortcutsOf: result.app.packageName } : {}) };
  };

  const row = (result: SearchResult, top: boolean, recent: boolean) => (
    <div
      key={result.key}
      class={`search-row${top ? ' top' : ''}`}
      onPointerDown={event => {
        const element = event.currentTarget as HTMLElement;
        press(event, {
          onTap: () => open(result, element.querySelector('.icon, .icon-letter')),
          onLongPress: () => {
            const request = rowMenu(result, element, recent);
            if (request !== null) {
              call({ type: 'haptic', kind: 'pick' });
              input.current?.blur();
              setMenu(request);
            }
            return false;
          },
        });
      }}
    >
      <span class="search-icon">
        <ResultIcon result={result} data={data} />
      </span>
      <div class="search-words">
        <div class="search-title">{titleOf(result)}</div>
        <div class="search-subtitle">{subtitleOf(result)}</div>
      </div>
    </div>
  );

  return (
    <div class={`search-panel${overlay ? ' floating' : ''}`} onPointerDown={event => press(event, { onTap: () => input.current?.blur() })}>
      <div class="search-head" style={{ paddingTop: `${state.insets.top + 8}px` }} onPointerDown={event => event.stopPropagation()}>
        <input
          ref={input}
          class="search"
          type="search"
          value={query}
          placeholder="Search apps, contacts, the web"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          enterKeyHint="go"
          onInput={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && results[0] !== undefined) {
              open(results[0], null);
            }
          }}
        />
        {overlay && (
          <button class="gear" aria-label="Close search" onPointerDown={event => press(event, { onTap: finish })}>
            ✕
          </button>
        )}
      </div>
      <div class="search-results" style={{ paddingBottom: `${state.insets.bottom + state.insets.dots + state.insets.ime + 24}px` }}>
        {query.trim() === '' ? (
          <>
            {recentRows.map(result => row(result, false, true))}
            {(recentRows.length === 0 || !state.contactsAccess) && (
              <div class="search-hint">
                {recentRows.length === 0 && (
                  <p>Apps, shortcuts, sums like 12*7, units like 5 km to mi{state.contactsAccess ? ', contacts' : ''}, and the web. Enter opens the first result. What you open shows here next time.</p>
                )}
                {!state.contactsAccess && (
                  <>
                    <p>Search can show your contacts. They stay on this phone: Florb never sends them to websites or to the sync server, unless you add a contact to Home.</p>
                    <button class="search-allow" onPointerDown={event => press(event, { onTap: () => call({ type: 'requestContacts' }) })}>
                      Allow contacts
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          results.map((result, index) => row(result, index === 0, false))
        )}
      </div>
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function titleOf(result: SearchResult): string {
  switch (result.kind) {
    case 'calc':
    case 'convert':
      return result.value;
    case 'app':
      return result.app.label;
    case 'shortcut':
      return result.shortcut.label;
    case 'web':
      return result.query;
    case 'contact':
      return result.contact.name;
    case 'provider':
      return result.item.title;
  }
}

function subtitleOf(result: SearchResult): string {
  switch (result.kind) {
    case 'calc':
      return `${result.title} · tap to copy`;
    case 'convert':
      return `${result.title} · tap to copy`;
    case 'app':
      return 'App';
    case 'shortcut':
      return result.app.label;
    case 'web':
      return 'Search the web';
    case 'contact':
      return 'Contact';
    case 'provider':
      return result.item.subtitle === undefined ? result.providerName : `${result.providerName} · ${result.item.subtitle}`;
  }
}

const GLYPHS = { calc: '=', convert: '⇄', web: '⌕' } as const;
/** The icon size of a row. `.search-icon` in styles.css has the same size. */
const ROW_ICON = 36;

function ResultIcon({ result, data }: { result: SearchResult; data: LauncherData }) {
  const shape = data.grid.iconShape;
  switch (result.kind) {
    case 'app':
      return <Icon app={result.app} size={ROW_ICON} shape={shape} badge={null} />;
    case 'shortcut':
      return <ShortcutIcon packageName={result.shortcut.packageName} shortcutId={result.shortcut.id} app={result.app} size={ROW_ICON} shape={shape} privateImages />;
    case 'calc':
    case 'convert':
    case 'web':
      return <GlyphIcon glyph={GLYPHS[result.kind]} size={ROW_ICON} shape="rounded" />;
    case 'contact':
      return <ContactIcon lookupKey={result.contact.key} name={result.contact.name} size={ROW_ICON} privateImages />;
    case 'provider':
      return <RemoteIcon src={result.item.icon ?? result.providerIcon} letter={result.providerName.slice(0, 1).toLocaleUpperCase()} size={ROW_ICON} />;
  }
}
