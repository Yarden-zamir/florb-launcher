/**
 * Search (README R34): the search pane, and the same panel over a grid or the app list (the `search` action).
 *
 * The sources that the page knows at once (searchSources.ts: the calculator, units, apps, shortcuts, web search) show in
 * the same frame as the key press. Contacts and the search providers of launcher panes answer later; their rows go
 * after all others, so a late answer never moves a row that shows.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { launch } from '../data';
import type { LauncherData } from '../model';
import { press } from '../press';
import { parseAppShortcuts, parseContacts, parseQueryId, type AppShortcut, type Contact, type LauncherState, type ProviderItem } from '../protocol';
import { SEARCH_LIMITS, localResults, stillMatching, type SearchResult } from '../searchSources';
import { call, notify, onProviderResults } from '../store';
import { Icon } from './Icon';

type Answer<T> = { readonly query: string; readonly rows: ReadonlyArray<T> };
type ProviderAnswer = Answer<ProviderItem> & { readonly name: string };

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
        setAnswers(before => new Map(before).set(event.paneId, { query: current.query, name: event.name, rows: event.items.slice(0, SEARCH_LIMITS.providerItems) }));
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
  /** Called with true while the query is not empty, and false again. */
  onQuery?: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const shortcuts = useAllShortcuts();
  const contacts = useContacts(query, state.contactsAccess);
  const providers = useProviders(query);
  const typed = query !== '';
  // The newest callback, without a new call on every render of the parent.
  const onQueryNow = useRef(onQuery);
  onQueryNow.current = onQuery;
  useEffect(() => onQueryNow.current?.(typed), [typed]);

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
        answer.rows.map((item): SearchResult => ({ kind: 'provider', key: `provider:${paneId}/${item.id}`, paneId, providerName: answer.name, item })),
      ),
    ];
  }, [query, state.apps, shortcuts, contacts, providers]);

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
    finish();
  };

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
      <div class="search-results" style={{ paddingBottom: `${state.insets.bottom + state.insets.ime + 24}px` }}>
        {query.trim() === '' ? (
          <div class="search-hint">
            <p>Apps, shortcuts, sums like 12*7, units like 5 km to mi{state.contactsAccess ? ', contacts' : ''}, and the web. Enter opens the first result.</p>
            {!state.contactsAccess && (
              <>
                <p>Search can show your contacts. They stay on this phone: Florb never sends them to websites or to the sync server.</p>
                <button class="search-allow" onPointerDown={event => press(event, { onTap: () => call({ type: 'requestContacts' }) })}>
                  Allow contacts
                </button>
              </>
            )}
          </div>
        ) : (
          results.map((result, index) => (
            <div
              key={result.key}
              class={`search-row${index === 0 ? ' top' : ''}`}
              onPointerDown={event => {
                const element = event.currentTarget as HTMLElement;
                press(event, { onTap: () => open(result, element.querySelector('.icon, .icon-letter')) });
              }}
            >
              <ResultIcon result={result} data={data} />
              <div class="search-words">
                <div class="search-title">{titleOf(result)}</div>
                <div class="search-subtitle">{subtitleOf(result)}</div>
              </div>
            </div>
          ))
        )}
      </div>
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

function ResultIcon({ result, data }: { result: SearchResult; data: LauncherData }) {
  switch (result.kind) {
    case 'app':
    case 'shortcut':
      return <Icon app={result.app} size={36} shape={data.grid.iconShape} />;
    case 'calc':
    case 'convert':
    case 'web':
      return <div class="search-glyph">{GLYPHS[result.kind]}</div>;
    case 'contact':
      return <div class="search-glyph round">{result.contact.name.slice(0, 1).toLocaleUpperCase()}</div>;
    case 'provider':
      return <div class="search-glyph">{result.providerName.slice(0, 1).toLocaleUpperCase()}</div>;
  }
}
