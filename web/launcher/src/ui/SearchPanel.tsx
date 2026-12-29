/**
 * Search (README R34): the search pane, and the same panel over a grid or the app list (the `search` action).
 *
 * The sources that the page knows at once (searchSources.ts: typed numbers, emails and links, the calculator, units,
 * apps, settings pages, shortcuts, web search, maps) show in the same frame as the key press. Contacts with their
 * details and calendar events (README R53, R54) come from the phone as one answer, after all local rows; the search
 * providers of launcher panes go last and show only after that answer, so a late answer never moves a row that shows.
 *
 * With an empty query, the panel shows the recent results (README R45, searchRecents.ts) in rows of the same shape, so
 * the first typed letter moves no row. Every row has an icon box of the same size from the first paint (README R46).
 * A long press opens a menu: Add to Home (README R47), the app's own entries, and for recent results Remove and Clear.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addToHome, appEntries, launch, startShortcut, useApps, useShownApps } from '../data';
import type { LauncherData } from '../model';
import { press } from '../press';
import {
  parseAppShortcuts,
  parseContacts,
  parseEvents,
  parseQueryId,
  type AppEntry,
  type AppShortcut,
  type CalendarEvent,
  type Contact,
  type LauncherState,
  type ProviderItem,
  type SearchPermission,
} from '../protocol';
import { formatContactDate, formatEventTime } from '../searchFormat';
import { forget, keepRecent, parseRecentResults, recentKey, recentOf, remember, resultOf, RECENT_RESULTS_KEY, type RecentResult } from '../searchRecents';
import {
  DEFAULT_SEARCH_SETTINGS,
  HANDLER_KINDS,
  isOn,
  parseSearchSettings,
  SEARCH_SETTINGS_KEY,
  SWIPE_ACTION_NAMES,
  withBlocked,
  type SearchSettings,
  type SwipeAction,
} from '../searchSettings';
import {
  ACTION_GLYPHS,
  appOfRow,
  chipsOf,
  contactText,
  detailGlyph,
  detailLabel,
  localResults,
  personShortcuts,
  phoneRows,
  SEARCH_LIMITS,
  shortcutsByPerson,
  stillMatching,
  swipeRun,
  swipeTypeOf,
  tileOf,
  type Chip,
  type ChipContext,
  type SearchResult,
  type SwipeRun,
} from '../searchSources';
import { call, notify, onProviderResults } from '../store';
import { Icon } from './Icon';
import { Menu, type MenuEntry, type MenuRequest } from './Menu';
import { startRowSwipe, type SwipeSide } from './rowSwipe';
import { saveSearchSettings, SearchSettingsSheet } from './SearchSettingsSheet';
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

type PhoneAnswer = { readonly query: string; readonly contacts: ReadonlyArray<Contact>; readonly events: ReadonlyArray<CalendarEvent> };

/**
 * Contacts and calendar events that match `query`, as one answer: the phone answers both at once, so neither moves the
 * other. Rows of an older answer stay while they still fit. `settled`: the answer to this query is here, so the rows
 * after these (providers) may show without a later move. `contacts` is null while contacts are off.
 */
function usePhoneSources(
  query: string,
  contactsOn: boolean,
  eventsOn: boolean,
): { readonly contacts: ReadonlyArray<Contact> | null; readonly events: ReadonlyArray<CalendarEvent>; readonly settled: boolean } {
  const [answer, setAnswer] = useState<PhoneAnswer>({ query: '', contacts: [], events: [] });
  const text = query.trim();
  useEffect(() => {
    if (text === '' || (!contactsOn && !eventsOn)) {
      return;
    }
    let live = true;
    Promise.all([
      contactsOn ? call({ type: 'searchContacts', query: text }).then(value => (value === null ? [] : parseContacts(value).slice(0, SEARCH_LIMITS.contacts))) : [],
      eventsOn ? call({ type: 'searchEvents', query: text }).then(value => (value === null ? [] : parseEvents(value).slice(0, SEARCH_LIMITS.events))) : [],
    ]).then(([contacts, events]) => {
      if (live) {
        setAnswer({ query: text, contacts, events });
      }
    });
    return () => {
      live = false;
    };
  }, [text, contactsOn, eventsOn]);
  if (text === '' || (!contactsOn && !eventsOn)) {
    return { contacts: contactsOn ? [] : null, events: [], settled: true };
  }
  const current = answer.query === text;
  const contacts = current ? answer.contacts : stillMatching(answer.contacts, query, contactText);
  const events = current ? answer.events : stillMatching(answer.events, query, event => `${event.title} ${event.location ?? ''}`);
  return { contacts: contactsOn ? contacts : null, events: eventsOn ? events : [], settled: current };
}

/** The answers of search providers, by pane id. Answers to an older query stay while their rows still fit. */
function useProviders(query: string, on: boolean): ReadonlyArray<readonly [string, ProviderAnswer]> {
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
    if (text === '' || !on) {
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
  }, [query, on]);
  const text = query.trim();
  if (!on) {
    return [];
  }
  return [...answers]
    .map(([paneId, answer]) => [paneId, answer.query === text ? answer : { ...answer, rows: stillMatching(answer.rows, query, item => item.title) }] as const)
    .filter(([, answer]) => answer.rows.length > 0)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
}

/** The stored search settings. Broken settings go back to the defaults, with a notice: search works on. */
function useSearchSettings(state: LauncherState): SearchSettings {
  const stored = state.data[SEARCH_SETTINGS_KEY];
  return useMemo(() => {
    try {
      return parseSearchSettings(stored);
    } catch (problem) {
      if (problem instanceof TypeError) {
        notify(`The search settings are broken, so search uses the defaults: ${problem.message}`);
        return DEFAULT_SEARCH_SETTINGS;
      }
      throw problem;
    }
  }, [stored]);
}

const PERMISSION_NAMES: { readonly [P in Exclude<SearchPermission, 'location'>]: { readonly button: string; readonly text: string } } = {
  contacts: {
    button: 'Allow contacts',
    text: 'Search can show your contacts with their numbers, emails and addresses. They stay on this phone: Florb never sends them to websites or to the sync server, unless you add a contact to Home.',
  },
  calendar: { button: 'Allow calendar', text: 'Search can show your calendar events of the last 4 and the next 8 weeks. They stay on this phone.' },
};

export function SearchPanel({
  state: launcher,
  data,
  overlay,
  onDone,
  onQuery,
  settingsAtStart = false,
}: {
  state: LauncherState;
  data: LauncherData;
  /** Over a grid or the app list, with a scrim and ✕. Else the whole pane. */
  overlay: boolean;
  /** The person opened a result or closed the overlay. */
  onDone: () => void;
  /** Called with true while the panel has something that Back closes (a query or a menu), and false again. */
  onQuery?: (open: boolean) => void;
  /** Opens with Search settings (the launcher settings' link). */
  settingsAtStart?: boolean;
}) {
  // Search does not find the apps that the focus mode hides (README R81).
  const state = useShownApps(launcher);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(settingsAtStart);
  const input = useRef<HTMLInputElement>(null);
  const settings = useSearchSettings(state);
  const shortcuts = useAllShortcuts();
  const contactsOn = state.access.contacts && isOn(settings, 'contacts');
  const eventsOn = state.access.calendar && isOn(settings, 'calendar');
  const phone = usePhoneSources(query, contactsOn, eventsOn);
  const providers = useProviders(query, isOn(settings, 'providers'));
  const [recents, updateRecents] = useRecents();
  const apps = useApps(state.apps);
  const installed = useMemo(() => new Set(state.apps.map(app => app.packageName)), [state.apps]);
  const typed = query !== '';
  const layered = typed || menu !== null || settingsOpen;
  // The newest callback, without a new call on every render of the parent.
  const onQueryNow = useRef(onQuery);
  onQueryNow.current = onQuery;
  useEffect(() => onQueryNow.current?.(layered), [layered]);

  // An overlay takes the keyboard at once; a search pane when it comes on screen. With "Keyboard at once" off, a tap on
  // the field opens it.
  useLayoutEffect(() => {
    if ((overlay || state.visible) && settings.keyboardAtOnce && !settingsAtStart) {
      input.current?.focus();
      call({ type: 'showKeyboard' });
    } else if (!overlay && !state.visible) {
      input.current?.blur();
    }
  }, [overlay, state.visible, settings.keyboardAtOnce, settingsAtStart]);

  const people = useMemo(() => {
    if (shortcuts === null || !isOn(settings, 'shortcuts')) {
      return new Map();
    }
    const visible = new Map([...apps].filter(([packageName]) => !settings.handlers.hidden.includes(packageName)));
    return shortcutsByPerson(shortcuts, personShortcuts(shortcuts), visible);
  }, [shortcuts, settings, apps]);

  const recentKeys = useMemo(() => recents.map(recentKey), [recents]);

  const results = useMemo((): ReadonlyArray<SearchResult> => {
    if (shortcuts === null) {
      return [];
    }
    return [
      ...localResults(query, state.apps, shortcuts, { settings, recentKeys }),
      ...phoneRows(query, phone.contacts, people, phone.events, phone.settled, settings),
      // Providers wait for the phone's answer, so they never move down when it comes.
      ...(phone.settled
        ? providers.flatMap(([paneId, answer]) =>
            answer.rows.slice(0, settings.max.providerItems).map(
              (item): SearchResult => ({
                kind: 'provider',
                key: `provider:${paneId}/${item.id}`,
                paneId,
                providerName: answer.name,
                ...(answer.icon === undefined ? {} : { providerIcon: answer.icon }),
                item,
              }),
            ),
          )
        : []),
    ];
  }, [query, state.apps, shortcuts, settings, recentKeys, phone, people, providers]);

  // Entries whose app is gone or hidden do not show; they stay stored until they fall off the end.
  const recentRows = useMemo(
    () =>
      recents
        .slice(0, settings.recents.keep)
        .flatMap(recent => resultOf(recent, apps) ?? [])
        .filter(result => {
          const app = appOfRow(result);
          return app === null || !settings.handlers.hidden.includes(app.packageName);
        }),
    [recents, apps, settings],
  );

  // The shortcuts of each app that are no person shortcuts, for the chips of app rows.
  const chipContext = useMemo((): ChipContext => {
    const persons = shortcuts === null ? new Set<string>() : personShortcuts(shortcuts);
    const byApp = new Map<string, AppShortcut[]>();
    for (const shortcut of shortcuts ?? []) {
      if (!persons.has(`${shortcut.packageName}/${shortcut.id}`)) {
        byApp.set(shortcut.packageName, [...(byApp.get(shortcut.packageName) ?? []), shortcut]);
      }
    }
    return { settings, installed, apps, shortcutsOf: packageName => (isOn(settings, 'shortcuts') ? byApp.get(packageName) ?? [] : []) };
  }, [shortcuts, settings, installed, apps]);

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
        startShortcut(result.shortcut.packageName, result.shortcut.id);
        break;
      case 'web':
        call({ type: 'webSearch', query: result.query });
        break;
      case 'contact':
        call({ type: 'openContact', key: result.contact.key });
        break;
      case 'detail': {
        const { kind, label, index } = result.detail;
        call({ type: 'openContact', key: result.contact.key, detail: { kind, label, index }, action: result.action });
        break;
      }
      case 'people': {
        // The row's own tap: the first app of the person. The buttons open the others.
        const [first] = result.shortcuts;
        open({ kind: 'shortcut', key: `shortcut:${first.shortcut.packageName}/${first.shortcut.id}`, shortcut: first.shortcut, app: first.app }, element);
        return;
      }
      case 'event':
        call({ type: 'openEvent', eventId: result.event.id, begin: result.event.begin, end: result.event.end });
        break;
      case 'setting': {
        const target = result.setting.target;
        if (target.kind === 'search') {
          input.current?.blur();
          setSettingsOpen(true);
          return;
        }
        call(target.kind === 'florb' ? { type: 'openSettings' } : { type: 'openSystemSettings', page: target.page });
        break;
      }
      case 'appAction':
        call({ type: result.action === 'uninstall' ? 'uninstall' : 'appInfo', packageName: result.app.packageName });
        break;
      case 'quick':
        call({ type: 'quickAction', action: result.action, value: result.value });
        break;
      case 'provider':
        call({ type: 'openProviderItem', paneId: result.paneId, itemId: result.item.id });
        break;
      default:
        throw new TypeError(`No way to open ${JSON.stringify(result satisfies never)}`);
    }
    const recent = recentOf(result);
    if (recent !== null && settings.recents.record && settings.recents.keep > 0) {
      updateRecents(list => keepRecent(remember(list, recent), settings.recents.keep));
    }
    finish();
  };

  /** Runs a swipe action of a row (README R66). */
  const runSwipe = (run: SwipeRun, element: Element) => {
    switch (run.kind) {
      case 'open':
        open(run.result, element.querySelector('.icon, .icon-letter'));
        return;
      case 'addToHome':
        addToHome(state, data, run.tile);
        return;
      case 'appInfo':
        call({ type: 'appInfo', packageName: run.packageName });
        finish();
        return;
      case 'uninstall':
        call({ type: 'uninstall', packageName: run.packageName });
        finish();
        return;
      case 'copy':
        navigator.clipboard.writeText(run.text).then(
          () => notify(`Copied ${run.text}`),
          () => notify('The clipboard refused the copy'),
        );
        return;
    }
  };

  /** The swipe actions of a row that it can do, by finger direction. */
  const swipesOf = (result: SearchResult): ReadonlyMap<SwipeSide, { readonly action: SwipeAction; readonly run: SwipeRun }> => {
    const type = swipeTypeOf(result);
    const sides = new Map<SwipeSide, { action: SwipeAction; run: SwipeRun }>();
    if (type === null) {
      return sides;
    }
    for (const side of ['right', 'left'] as const) {
      const action = settings.swipes[type][side];
      const run = action === null ? null : swipeRun(result, action, apps, settings.engine);
      if (action !== null && run !== null) {
        sides.set(side, { action, run });
      }
    }
    return sides;
  };

  /** Hides an app from search, or blocks it for one kind of action (README R64). */
  const neverShow = (packageName: string, handler: Chip['handler'] | null) => {
    saveSearchSettings(withBlocked(settings, handler, packageName));
    const name = apps.get(packageName)?.label ?? packageName;
    notify(handler === null ? `${name} is hidden from search.` : `${name} no longer shows for ${HANDLER_KINDS.find(kind => kind.id === handler)?.label.toLocaleLowerCase()}.`, {
      label: 'Search settings',
      run: () => setSettingsOpen(true),
    });
  };

  /** The menu of a long press on a row, or null when the row has no entries (a sum or a unit). */
  const rowMenu = (result: SearchResult, element: Element, recent: boolean): MenuRequest | null => {
    const tile = tileOf(result, apps, settings.engine);
    const app = appOfRow(result);
    const entries: MenuEntry[] = [
      ...(tile === null ? [] : [{ label: 'Add to Home', icon: 'home' as const, run: () => addToHome(state, data, tile) }]),
      // A typed link: the add sheet with its live preview (README R61).
      ...(result.kind === 'quick' && result.action === 'browse' ? [{ label: 'Add site to Florb…', icon: 'grid' as const, run: () => call({ type: 'openAddSite', url: result.value }) }] : []),
      ...(result.kind === 'app' ? appEntries(result.app.packageName, result.app.private) : []),
      ...(app === null || app.private === true ? [] : [{ label: `Never show ${app.label} in search`, icon: 'remove' as const, run: () => neverShow(app.packageName, null) }]),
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
    return { anchor: rectOf(element), title: titleOf(result, apps, recent), entries, ...(result.kind === 'app' ? { shortcutsOf: result.app.packageName } : {}) };
  };

  /** The menu of a long press on a chip: Add to Home of its result, and never to show its app here. */
  const chipMenu = (chip: Chip, element: Element): MenuRequest | null => {
    const tile = tileOf(chip.result, apps, settings.engine);
    const app = chip.packageName === undefined ? undefined : apps.get(chip.packageName);
    const entries: MenuEntry[] = [
      ...(tile === null ? [] : [{ label: 'Add to Home', icon: 'home' as const, run: () => addToHome(state, data, tile) }]),
      ...(app === undefined ? [] : [{ label: `Never show ${app.label} here`, icon: 'remove' as const, run: () => neverShow(app.packageName, chip.handler) }]),
    ];
    return entries.length === 0 ? null : { anchor: rectOf(element), title: chip.label, entries };
  };

  const showMenu = (request: MenuRequest | null) => {
    if (request !== null) {
      call({ type: 'haptic', kind: 'pick' });
      input.current?.blur();
      setMenu(request);
    }
  };

  /**
   * A row (README R65): the icon, the name and its second text on the first line; the chips under it, which wrap. The
   * name has the whole width, so a chip never cuts it. A row knows its chips when it comes, so it never grows later.
   */
  const row = (result: SearchResult, top: boolean, recent: boolean) => {
    const chips = recent ? [] : chipsOf(result, chipContext);
    const swipes = swipesOf(result);
    const sides = new Set(swipes.keys());
    return (
      <div
        key={result.key}
        class={`search-row${top ? ' top' : ''}${chips.length > 0 ? ' with-chips' : ''}`}
        data-florb-swipe={sides.size === 0 ? undefined : [...sides].join(' ')}
        onPointerDown={event => {
          const element = event.currentTarget as HTMLElement;
          press(event, {
            onTap: () => open(result, element.querySelector('.icon, .icon-letter')),
            onLongPress: () => {
              showMenu(rowMenu(result, element, recent));
              return false;
            },
          });
          const body = element.querySelector<HTMLElement>('.search-row-body');
          if (body !== null) {
            startRowSwipe(event, element, body, sides, side => {
              const swipe = swipes.get(side);
              if (swipe !== undefined) {
                runSwipe(swipe.run, element);
              }
            });
          }
        }}
      >
        {[...swipes].map(([side, swipe]) => (
          <div key={side} class={`swipe-under ${side} action-${swipe.action}`} aria-hidden="true">
            {SWIPE_ACTION_NAMES[swipe.action]}
          </div>
        ))}
        <div class="search-row-body">
          <div class="search-line">
            <span class="search-icon">
              <ResultIcon result={result} data={data} />
            </span>
            <div class="search-words">
              <div class="search-title">{titleOf(result, apps, recent)}</div>
              <div class="search-subtitle">{subtitleOf(result, apps, recent)}</div>
            </div>
          </div>
          {chips.length > 0 && (
            <div class="search-chips">
              {chips.map(chip => (
                <button
                  key={chip.key}
                  class="search-chip"
                  aria-label={chip.label}
                  onPointerDown={event => {
                    event.stopPropagation();
                    const element = event.currentTarget as HTMLElement;
                    press(event, {
                      onTap: () => open(chip.result, null),
                      onLongPress: () => {
                        showMenu(chipMenu(chip, element));
                        return false;
                      },
                    });
                  }}
                >
                  {chip.packageName !== undefined ? (
                    <Icon app={apps.get(chip.packageName)} size={CHIP_ICON} shape={data.grid.iconShape} badge={null} />
                  ) : (
                    <span class="chip-glyph">{chip.glyph}</span>
                  )}
                  <span class="search-chip-label">{chip.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const missing = (['contacts', 'calendar'] as const).filter(permission => !state.access[permission] && isOn(settings, permission));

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
            if (event.key === 'Enter' && settings.enterOpensFirst && results[0] !== undefined) {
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
            <div class="search-hint">
              {recentRows.length === 0 && (
                <p>
                  Apps, shortcuts, settings, sums like 12*7, units like 5 km to mi{contactsOn ? ', contacts with their numbers, emails and addresses' : ''}
                  {eventsOn ? ', calendar events' : ''}, numbers, emails and links that you type, maps, and the web. Enter opens the first result. What you open
                  shows here next time.
                </p>
              )}
              {missing.map(permission => (
                <div key={permission}>
                  <p>{PERMISSION_NAMES[permission].text}</p>
                  <button class="search-allow" onPointerDown={event => press(event, { onTap: () => call({ type: 'requestPermission', permission }) })}>
                    {PERMISSION_NAMES[permission].button}
                  </button>
                </div>
              ))}
              <button
                class="search-settings-link"
                onPointerDown={event => {
                  event.stopPropagation();
                  press(event, {
                    onTap: () => {
                      input.current?.blur();
                      setSettingsOpen(true);
                    },
                  });
                }}
              >
                Search settings
              </button>
            </div>
          </>
        ) : (
          results.map((result, index) => row(result, index === 0, false))
        )}
      </div>
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {settingsOpen && (
        <SearchSettingsSheet
          settings={settings}
          apps={launcher.apps}
          bottom={state.insets.bottom + state.insets.dots}
          permissions={missing.map(permission => ({ label: PERMISSION_NAMES[permission].button, run: () => call({ type: 'requestPermission', permission }) }))}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

const ACTION_NAMES = {
  call: 'Call',
  message: 'Message',
  email: 'Email',
  navigate: 'Directions',
  waze: 'Waze',
  browse: 'Open',
  open: 'Open',
  whatsapp: 'WhatsApp',
  maps: 'Search maps',
} as const;

/** The value of a detail for people: a date as a date. */
function detailValue(result: Extract<SearchResult, { kind: 'detail' }>): string {
  return result.detail.kind === 'event' ? formatContactDate(result.detail.value) : result.detail.value;
}

function titleOf(result: SearchResult, apps: ReadonlyMap<string, AppEntry>, recent: boolean): string {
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
    case 'detail':
      // A recent detail shows outside its contact's group: the name leads.
      return recent ? result.contact.name : detailValue(result);
    case 'people':
      return result.name;
    case 'event':
      return result.event.title;
    case 'setting':
      return result.setting.title;
    case 'appAction':
      return `${result.action === 'uninstall' ? 'Uninstall' : 'App info:'} ${result.app.label}`;
    case 'quick':
      return result.action === 'browse' ? result.value.slice('https://'.length) : result.value;
    case 'provider':
      return result.item.title;
  }
}

function subtitleOf(result: SearchResult, apps: ReadonlyMap<string, AppEntry>, recent: boolean): string {
  switch (result.kind) {
    case 'calc':
    case 'convert':
      return `${result.title} · tap to copy`;
    case 'app':
      return 'App';
    case 'shortcut':
      return result.app.label;
    case 'web':
      return 'Search the web';
    case 'contact':
      return [result.contact.organization, result.contact.nickname].filter(part => part !== undefined).join(' · ') || 'Contact';
    case 'detail': {
      const label = [detailLabel(result.detail, apps), ...(result.detail.primary ? ['Default'] : [])].join(' · ');
      return recent ? `${ACTION_NAMES[result.action]} · ${label} · ${detailValue(result)}` : label;
    }
    case 'people':
      return result.shortcuts.map(({ app }) => app.label).join(' · ');
    case 'event':
      return [formatEventTime(result.event, Date.now()), result.event.location].filter(part => part !== undefined).join(' · ');
    case 'setting':
      return result.setting.target.kind === 'android' ? 'Android settings' : 'Florb';
    case 'appAction':
      return 'App';
    case 'quick':
      return result.action === 'browse' ? 'Open in the browser' : ACTION_NAMES[result.action];
    case 'provider':
      return result.item.subtitle === undefined ? result.providerName : `${result.providerName} · ${result.item.subtitle}`;
  }
}

const GLYPHS = { calc: '=', convert: '⇄', web: '⌕', setting: '⚙' } as const;
const QUICK_GLYPHS = { ...ACTION_GLYPHS, whatsapp: ACTION_GLYPHS.message, waze: ACTION_GLYPHS.navigate } as const;
/** The icon size of a row. `.search-icon` in styles.css has the same size. */
const ROW_ICON = 36;
/** The icon of an app in a chip. */
const CHIP_ICON = 16;

function ResultIcon({ result, data }: { result: SearchResult; data: LauncherData }) {
  const shape = data.grid.iconShape;
  switch (result.kind) {
    case 'app':
    case 'appAction':
      return <Icon app={result.app} size={ROW_ICON} shape={shape} badge={null} />;
    case 'shortcut':
      return <ShortcutIcon packageName={result.shortcut.packageName} shortcutId={result.shortcut.id} app={result.app} size={ROW_ICON} shape={shape} privateImages />;
    case 'calc':
    case 'convert':
    case 'web':
    case 'setting':
      return <GlyphIcon glyph={GLYPHS[result.kind]} size={ROW_ICON} shape="rounded" />;
    case 'quick':
      return <GlyphIcon glyph={QUICK_GLYPHS[result.action]} size={ROW_ICON} shape="rounded" />;
    case 'contact':
      return <ContactIcon lookupKey={result.contact.key} name={result.contact.name} size={ROW_ICON} privateImages />;
    case 'detail':
      // A detail shows as its own row only among the recent results: the contact's photo with the action's sign.
      return <ContactIcon lookupKey={result.contact.key} name={result.contact.name} size={ROW_ICON} privateImages badge={detailGlyph(result.detail.kind, result.action)} />;
    case 'people':
      return <GlyphIcon glyph={result.name.slice(0, 1).toLocaleUpperCase()} size={ROW_ICON} shape="round" />;
    case 'event':
      return (
        <span class="event-icon" style={{ borderColor: result.event.color ?? 'currentColor' }}>
          {new Date(result.event.begin).getDate()}
        </span>
      );
    case 'provider':
      return <RemoteIcon src={result.item.icon ?? result.providerIcon} letter={result.providerName.slice(0, 1).toLocaleUpperCase()} size={ROW_ICON} />;
  }
}
