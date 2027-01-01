/**
 * The state of a launcher page: the launcher state from the bridge, kept up to date by its events, and the stored
 * data with writes that show at once. Problems show as a notice on the page, never only in the console.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { BridgeError, connect } from './bridge';
import { parseAction, type Action } from './actions';
import { activeMode, changedKeys, focusOf } from './focus';
import { InvalidDataError } from './model';
import { setLiveIconsVisible } from './ui/liveVisibility';
import type { CarryEvent, Json, LauncherEvent, LauncherState, Request, SitePreview, SwipeDirection } from './protocol';

const bridge = connect();
let state: LauncherState = bridge.initial;
setLiveIconsVisible(state.visible);
const listeners = new Set<() => void>();

function set(next: LauncherState): void {
  state = next;
  setLiveIconsVisible(next.visible);
  listeners.forEach(listener => listener());
}

/** Launcher events for the page's own layers and gestures. `hidden`: the pane left the screen. */
export type Command =
  | { readonly type: 'home'; readonly again: boolean }
  | { readonly type: 'searchSettings' }
  | { readonly type: 'back' }
  | { readonly type: 'hidden' }
  | { readonly type: 'swipe'; readonly direction: SwipeDirection }
  /** Another app asked for this action (README R60). */
  | { readonly type: 'run'; readonly action: Action }
  /** The add sheet only (README R61). */
  | { readonly type: 'sitePreview'; readonly preview: SitePreview }
  | { readonly type: 'clipboardUrl'; readonly url: string };
const commandListeners = new Set<(command: Command) => void>();

export type ProviderResults = Extract<LauncherEvent, { type: 'providerResults' }>;
const providerListeners = new Set<(results: ProviderResults) => void>();

/** The answers of search providers (`askProviders`). */
export function onProviderResults(listener: (results: ProviderResults) => void): () => void {
  providerListeners.add(listener);
  return () => providerListeners.delete(listener);
}

export type PortalEvent = Extract<LauncherEvent, { type: 'portalStates' | 'portalSnapshot' }>;
const portalListeners = new Set<(event: PortalEvent) => void>();

/** What the phone shows in the portals of this grid, and the pictures of portals (README R68). */
export function onPortalEvent(listener: (event: PortalEvent) => void): () => void {
  portalListeners.add(listener);
  return () => portalListeners.delete(listener);
}

const claimListeners = new Set<(paneId: string) => void>();

/** A pane in a portal of this grid claims the press that starts now (README R87). */
export function onPortalClaim(listener: (paneId: string) => void): () => void {
  claimListeners.add(listener);
  return () => claimListeners.delete(listener);
}

const carryListeners = new Set<(event: CarryEvent) => void>();

/** A drag that another page handed to this page (README R87). */
export function onCarry(listener: (event: CarryEvent) => void): () => void {
  carryListeners.add(listener);
  return () => carryListeners.delete(listener);
}

export type Notice = { readonly id: number; readonly text: string; readonly action?: { readonly label: string; readonly run: () => void } };
let notices: ReadonlyArray<Notice> = [];
const noticeListeners = new Set<() => void>();
let nextNotice = 1;

/**
 * Shows a short message at the bottom of the page. It goes away after `ms`. The same text again replaces the notice
 * that shows it, so a repeated tap or problem shows one notice, with its full time.
 */
export function notify(text: string, action?: Notice['action'], ms = 4000): void {
  const notice: Notice = { id: nextNotice++, text, action };
  notices = [...notices.filter(shown => shown.text !== text).slice(-2), notice];
  noticeListeners.forEach(listener => listener());
  setTimeout(() => dismiss(notice.id), ms);
}

export function dismiss(id: number): void {
  notices = notices.filter(notice => notice.id !== id);
  noticeListeners.forEach(listener => listener());
}

function reportProblem(problem: unknown): void {
  notify(problem instanceof Error ? problem.message : String(problem), undefined, 8000);
}

addEventListener('error', event => reportProblem(event.error ?? event.message));
addEventListener('unhandledrejection', event => reportProblem(event.reason));

bridge.on(event => {
  switch (event.type) {
    case 'reply':
      throw new BridgeError('A reply reached the page listeners');
    case 'apps':
      return set({ ...state, apps: event.apps });
    case 'profiles':
      return set({ ...state, profiles: event.profiles, privateApps: event.privateApps });
    case 'panes':
      return set({ ...state, panes: event.panes, offMap: event.offMap });
    case 'data': {
      const data = { ...state.data };
      if (event.value === null) {
        delete data[event.key];
      } else {
        data[event.key] = event.value;
      }
      return set({ ...state, data });
    }
    case 'insets':
      return set({ ...state, insets: event.insets });
    case 'theme':
      return set({ ...state, theme: event.theme });
    case 'recents':
      return set({ ...state, recents: event.recents });
    case 'notifications':
      return set({ ...state, notifications: event.notifications });
    case 'access':
      return set({ ...state, access: event.access });
    case 'glance':
      return set({ ...state, glance: event.glance });
    case 'focus':
      return set({ ...state, focus: event.focus });
    case 'providerResults':
      providerListeners.forEach(listener => listener(event));
      return;
    case 'portalStates':
    case 'portalSnapshot':
      portalListeners.forEach(listener => listener(event));
      return;
    case 'carry':
      carryListeners.forEach(listener => listener(event));
      return;
    case 'portalClaim':
      claimListeners.forEach(listener => listener(event.paneId));
      return;
    case 'searchQuery':
    case 'searchOpen':
      // The bundled pages ask; they are never a search provider.
      throw new BridgeError(`A ${event.type} event reached a page that is not a search provider`);
    case 'visible':
      set({ ...state, visible: event.visible });
      if (!event.visible) {
        commandListeners.forEach(listener => listener({ type: 'hidden' }));
      }
      return;
    case 'home':
    case 'back':
    case 'swipe':
    case 'searchSettings':
      commandListeners.forEach(listener => listener(event));
      return;
    case 'sitePreview':
    case 'clipboardUrl':
      commandListeners.forEach(listener => listener(event));
      return;
    case 'action': {
      const action = parseAction(event.action, 'action');
      commandListeners.forEach(listener => listener({ type: 'run', action }));
      return;
    }
  }
});

// Florb learns how to reach this page from its first message. The answer is the newest state.
bridge
  .request({ type: 'hello' })
  .then(value => {
    if (bridge.native) {
      // Parts that did not change stay the same objects, so nothing draws again for them.
      const answer = value as unknown as LauncherState;
      const same = Object.entries(state).filter(([key, part]) => JSON.stringify(part) === JSON.stringify(answer[key as keyof LauncherState]));
      set({ ...answer, ...Object.fromEntries(same) });
    }
  })
  .catch(reportProblem);

export function getState(): LauncherState {
  return state;
}

export function useLauncher(): LauncherState {
  const [, setVersion] = useState(0);
  // The state of the first render. The effect runs after the paint, and a hidden page paints late: the answer to hello
  // can come in between. Without this check the page shows the state of its start script until the next change.
  const rendered = useRef(state);
  useEffect(() => {
    const listener = () => setVersion(version => version + 1);
    listeners.add(listener);
    if (state !== rendered.current) {
      listener();
    }
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return state;
}

export function useNotices(): ReadonlyArray<Notice> {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion(version => version + 1);
    noticeListeners.add(listener);
    return () => {
      noticeListeners.delete(listener);
    };
  }, []);
  return notices;
}

export function onCommand(listener: (command: Command) => void): () => void {
  commandListeners.add(listener);
  return () => commandListeners.delete(listener);
}

/** Sends a request. A refusal shows as a notice; the promise then gives null. */
export function call(request: Request): Promise<Json> {
  return bridge.request(request).catch(problem => {
    reportProblem(problem);
    return null;
  });
}

/**
 * Sends a request without a notice: a refusal rejects the promise. For requests that run on their own in the
 * background (the weather and the events of At a Glance), where a notice on every refusal would only disturb.
 */
export function ask(request: Request): Promise<Json> {
  return bridge.request(request);
}

/**
 * The name of the focus mode that shows one of `keys` in another way (focus.ts `changedKeys`), or null. A page shows
 * that key with the mode's tiles, so a write of it would store them in the layout.
 */
function modeThatChanges(keys: ReadonlyArray<string>): string | null {
  let focus;
  try {
    focus = focusOf(state.data);
  } catch (problem) {
    // Broken modes show nothing in another way: the page says that the data is broken (data.ts).
    if (problem instanceof InvalidDataError) {
      return null;
    }
    throw problem;
  }
  const mode = activeMode(focus, state.focus);
  const changed = changedKeys(mode);
  return mode !== null && keys.some(key => changed.has(key)) ? mode.name : null;
}

/**
 * Writes several keys of the stored data. The page shows them at once; other panes get them from the launcher. While a
 * focus mode changes one of the keys, nothing is written and a notice says why (README R81).
 */
export function setData(entries: Readonly<Record<string, Json>>): void {
  const mode = modeThatChanges(Object.keys(entries));
  if (mode !== null) {
    notify(`${mode} changes these tiles. Turn off ${mode} to change them, or change ${mode} in the layout editor.`);
    return;
  }
  const data = { ...state.data };
  for (const [key, value] of Object.entries(entries)) {
    if (value === null) {
      delete data[key];
    } else {
      data[key] = value;
    }
  }
  const before = state.data;
  set({ ...state, data });
  for (const [key, value] of Object.entries(entries)) {
    bridge.request({ type: 'setData', key, value }).catch(problem => {
      // The launcher did not store it: show the stored value again, so the page never shows what is not kept.
      const restored = { ...state.data };
      if (before[key] === undefined) {
        delete restored[key];
      } else {
        restored[key] = before[key];
      }
      set({ ...state, data: restored });
      reportProblem(problem);
    });
  }
}
