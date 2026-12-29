import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addToHome, appEntries, carryToHome, launch, useShownApps } from '../data';
import { rectOf, useWindowSize } from '../dom';
import { FOCUS_ALLOW_MINUTES, hiddenByMode, type FocusMode } from '../focus';
import { GRID_LIMITS, KEYS, toJson, type LauncherData } from '../model';
import { onTap, press } from '../press';
import { byProfile } from '../profiles';
import type { AppEntry, LauncherState } from '../protocol';
import { byLabel, searchApps } from '../search/apps';
import { call, setData } from '../store';
import { badgeFor } from '../badges';
import { Icon } from '../ui/Icon';
import { Menu, type MenuRequest } from '../ui/Menu';
import { SearchPanel } from '../ui/SearchPanel';
import { useLayer } from '../ui/layers';
import { Notices } from '../ui/Notices';
import { Page, usePageCommands } from '../ui/Page';
import { Sheet, SheetButton, Stepper } from '../ui/Sheet';
import { ProfileHeader } from './ProfileHeader';

export function DrawerApp() {
  return <Page>{(state, { data, mode }) => <Drawer state={state} data={data} mode={mode} />}</Page>;
}

/** The personal apps, A to Z, then the apps of each other profile under its header (README R90), with search. Hidden apps show only while searching. New apps have a dot until they open. */
function Drawer({ state, data, mode }: { state: LauncherState; data: LauncherData; mode: FocusMode | null }) {
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [sheet, setSheet] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { width } = useWindowSize();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // The apps that the focus mode hides are not here, also not in the search of the list (README R81).
  const shownApps = useShownApps(state).apps;
  const sorted = useMemo(() => byLabel(shownApps), [shownApps]);
  const modeHides = hiddenByMode(mode, state.focus, Date.now()).size;
  const shown = useMemo(() => (query.trim() === '' ? sorted.filter(app => !app.hidden) : searchApps(sorted, query)), [query, sorted]);
  // The results of a search are one list, best first; the badge on the icon tells the profile.
  const { personal, sections } = useMemo(
    () => (query.trim() === '' ? byProfile(shown, state.profiles ?? []) : { personal: shown, sections: [] }),
    [query, shown, state.profiles],
  );
  const known = useMemo(() => (data.known === null ? null : new Set(data.known)), [data.known]);

  // The first run of the app list: every app that is installed now counts as known.
  useEffect(() => {
    if (data.known === null && state.apps.length > 0) {
      setData({ [KEYS.known]: toJson(state.apps.map(app => app.packageName)) });
    }
  }, [data.known, state.apps]);

  const reset = () => {
    setQuery('');
    setMenu(null);
    setSheet(false);
    setSearchOpen(false);
    input.current?.blur();
    list.current?.scrollTo({ top: 0 });
  };

  const openSearch = () => {
    reset();
    setSearchOpen(true);
  };
  // Folders and the grid menu are not on this page.
  usePageCommands(data, { openSearch }, reset);
  useLayer(
    () => {
      setQuery('');
      input.current?.blur();
    },
    { open: query !== '', holds: false },
  );

  // The private space locked: a menu of one of its apps goes too (README R90).
  useEffect(() => setMenu(null), [state.privateApps]);

  const first = personal[0];
  const columns = data.drawer.columns;
  const slot = (width - 16) / columns;
  const icon = Math.min(data.grid.iconSize, slot - 16);

  const open = (app: AppEntry, element: Element | null) => {
    launch(data, app.packageName, element);
    setQuery('');
    input.current?.blur();
  };

  const settingsMenu = (anchor: MenuRequest['anchor']): MenuRequest => ({
    anchor,
    entries: [
      { label: 'App list settings', icon: 'grid', run: () => setSheet(true) },
      { label: 'Launcher settings', icon: 'settings', run: () => call({ type: 'openSettings' }) },
    ],
  });

  const pressApp = (app: AppEntry) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    // In a portal, the long press of an app belongs to this page, so the app can go on to Home (README R87).
    call({ type: 'claimPress' });
    press(event, {
      onTap: () => open(app, element.querySelector('.icon, .icon-letter')),
      onLongPress: () => {
        call({ type: 'haptic', kind: 'pick' });
        input.current?.blur();
        setMenu({
          anchor: rectOf(element),
          title: app.label,
          shortcutsOf: app.packageName,
          entries: [
            ...(app.private === true
              ? []
              : [
                  { label: 'Add to Home', icon: 'home' as const, run: () => addToHome(state, data, { kind: 'app', packageName: app.packageName }) },
                  { label: app.hidden ? 'Show in app list' : 'Hide from app list', run: () => call({ type: 'setAppHidden', packageName: app.packageName, hidden: !app.hidden }) },
                ]),
            ...appEntries(app.packageName, app.private),
          ],
        });
      },
      // Keep holding and move: the menu goes, and the app goes to Home with the finger (README R87).
      onDragStart: () => {
        setMenu(null);
        if (app.private !== true) {
          carryToHome(state, data, mode, app.packageName);
        }
      },
    });
  };

  const appSlot = (app: AppEntry) => (
    <div key={app.packageName} role="button" tabIndex={0} class={`drawer-slot press${app.hidden ? ' hidden-app' : ''}`} onPointerDown={pressApp(app)} aria-label={app.label}>
      <Icon app={app} size={icon} shape={data.grid.iconShape} badge={badgeFor(state.notifications, data.grid.notificationDots, [app.packageName])} />
      <div class="label" dir="auto">
        {known !== null && app.private !== true && !known.has(app.packageName) && <span class="new-dot" />}
        {app.label}
      </div>
    </div>
  );

  return (
    <>
      <div
        ref={list}
        class="drawer"
        onScroll={() => {
          if (document.activeElement === input.current) {
            input.current?.blur();
          }
        }}
        onPointerDown={event =>
          press(event, {
            onTap: () => setMenu(null),
            onLongPress: at => {
              call({ type: 'haptic', kind: 'pick' });
              setMenu(settingsMenu({ x: at.x, y: at.y, width: 0, height: 0 }));
              return false;
            },
          })
        }
      >
        <div class="drawer-head" style={{ paddingTop: `${state.insets.top + 8}px` }} onPointerDown={event => event.stopPropagation()}>
          <input
            ref={input}
            class="search"
            type="search"
            dir="auto"
            aria-label="Search apps"
            value={query}
            placeholder="Search apps"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck={false}
            enterKeyHint="go"
            onInput={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && first !== undefined) {
                open(first, null);
              }
            }}
          />
          <button
            class="gear"
            aria-label="Settings"
            onPointerDown={event => {
              // The event has no currentTarget any more when the tap ends: keep the element now.
              const gear = event.currentTarget as Element;
              press(event, { onTap: () => setMenu(settingsMenu(rectOf(gear))) });
            }}
          >
            ⚙
          </button>
        </div>
        <div class="drawer-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, paddingBottom: `${state.insets.bottom + state.insets.dots + state.insets.ime + 24}px` }}>
          {personal.map(appSlot)}
          {sections.map(section => (
            <Fragment key={section.profile.id}>
              <ProfileHeader section={section} />
              {section.apps.map(appSlot)}
            </Fragment>
          ))}
        </div>
        {shown.length === 0 && (query.trim() !== '' || state.apps.length === 0) && <div class="message">{state.apps.length === 0 ? 'Loading apps…' : 'No apps match'}</div>}
        {mode !== null && modeHides > 0 && (
          <div class="focus-hidden" style={{ marginBottom: `${state.insets.bottom + state.insets.dots + state.insets.ime + 24}px` }}>
            <span>
              {mode.name} hides {modeHides === 1 ? '1 app' : `${modeHides} apps`}.
            </span>
            <button class="chip" onPointerDown={onTap(() => call({ type: 'allowHiddenApps' }))}>
              Show for {FOCUS_ALLOW_MINUTES} minutes
            </button>
          </div>
        )}
      </div>
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {searchOpen && <SearchPanel state={state} data={data} overlay onDone={() => setSearchOpen(false)} />}
      {sheet && (
        <Sheet title="App list settings" onClose={() => setSheet(false)}>
          <Stepper
            label="Columns"
            value={columns}
            range={GRID_LIMITS.drawerColumns}
            onChange={value => setData({ [KEYS.drawer]: toJson({ ...data.drawer, columns: value }) })}
          />
          <SheetButton
            label="Launcher settings"
            onPress={() => {
              setSheet(false);
              call({ type: 'openSettings' });
            }}
          />
        </Sheet>
      )}
      <Notices />
    </>
  );
}
