/** The settings screens with the native side in memory: what a person taps, and what the layout is after it. */
import React from 'react';
import { Alert, AppState, DeviceEventEmitter } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { newAndroidWidgetPane, newSitePane, newWidgetPane, type Config } from '../src/config';
import { seedConfig } from '../src/seed';
import { finishedPane, paneProblem } from '../src/settings/PaneEditor';
import { EXAMPLE_WIDGET } from '../web/launcher/src/widget';

const mockApps = [
  { label: 'Chrome', packageName: 'pkg.chrome', icon: '' },
  { label: 'Slack', packageName: 'pkg.slack', icon: '' },
];
const mockPhone = {
  json: '',
  generation: 1,
  isHome: false,
  /** The stored server of the remote control, and each server that the settings set. */
  server: 'https://a.example',
  servers: [] as string[],
  /** The reason of the last write. */
  replaces: '',
  appsFail: false,
  shown: [] as string[],
  picked: [] as string[],
  /** What Android's document picker answers. */
  pickFile: async () => '',
};

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../src/remote/runtime', () => ({
  startRemote: () => {},
  useRemote: () => ({ settings: { enabled: true, server: mockPhone.server, diagnostics: true }, status: { kind: 'off' }, live: false }),
  setRemoteServer: (server: string) => {
    mockPhone.servers.push(server);
    mockPhone.server = server;
    return true;
  },
}));

jest.mock('../src/launcher', () => ({
  loadApps: async () => {
    if (mockPhone.appsFail) {
      throw new Error('no apps today');
    }
    return mockApps;
  },
  watchAppChanges: () => () => {},
  isDefaultHome: async () => mockPhone.isHome,
  requestDefaultHome: async () => true,
  openHomeSettings: async () => {
    throw new Error('no such screen');
  },
}));

jest.mock('../specs/NativeFlorb', () => ({
  __esModule: true,
  default: {
    readConfig: () => ({ generation: mockPhone.generation, json: mockPhone.json }),
    setConfig: async (json: string, base: number, replaces: string) => {
      if (base !== mockPhone.generation) {
        return JSON.stringify({ outcome: 'changed', generation: mockPhone.generation });
      }
      mockPhone.json = json;
      mockPhone.replaces = replaces;
      mockPhone.generation += 1;
      return JSON.stringify({ outcome: 'stored', generation: mockPhone.generation });
    },
    listLayoutCopies: async () => '[]',
    pickLayoutFile: () => mockPhone.pickFile(),
    getFocus: () => JSON.stringify({ mode: null, allowAppsUntil: null, byHand: false, missing: [] }),
    setLauncherApps: () => {},
    showPage: (x: number, y: number) => mockPhone.shown.push(`${x},${y}`),
    pickElements: (id: string) => mockPhone.picked.push(id),
    uninstalledApps: async () => '[]',
    listIconPacks: async () => '[]',
    clearLauncherBundle: async () => mockBundle,
    launcherBundleStatus: async () => mockBundle,
  },
}));
const mockBundle = JSON.stringify({ active: null, serving: 'apk', pending: false, refused: null, otherApp: null });

const layout = (): Config => JSON.parse(mockPhone.json) as Config;
const labels = () => layout().panes.map(pane => pane.label);
const settle = () => act(async () => new Promise<void>(done => setTimeout(done, 0)));

let screen: ReactTestRenderer;
let FlorbSettings: typeof import('../src/roots').FlorbSettings;

const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const allText = () => textOf(screen.root);
/** The pressable with this accessibility name or this text. */
function target(name: string): ReactTestInstance {
  const found = screen.root.findAll(node => typeof node.props.onPress === 'function' && (node.props.accessibilityLabel === name || textOf(node) === name));
  if (found.length === 0) {
    throw new Error(`Nothing to tap: ${name}. The screen says: ${allText()}`);
  }
  return found[0];
}
async function tap(name: string) {
  const { onPress, disabled } = target(name).props;
  expect(disabled ?? false).toBe(false);
  await act(async () => onPress({ nativeEvent: { pageX: 100, pageY: 100 } }));
  await settle();
}
async function type(name: string, text: string, prop = 'onChangeText') {
  const field = screen.root.findAll(node => node.props.accessibilityLabel === name && typeof node.props[prop] === 'function')[0];
  await act(async () => field.props[prop](text));
}
async function open(config: Config | string) {
  mockPhone.json = typeof config === 'string' ? config : JSON.stringify(config);
  mockPhone.generation += 1;
  // The event of a native write, so the store of the module reads this layout.
  await act(async () => {
    DeviceEventEmitter.emit('florbConfigChanged', { local: true });
    screen = create(<FlorbSettings />);
  });
  await settle();
}

beforeEach(() => {
  Object.assign(mockPhone, { server: 'https://a.example', servers: [], isHome: false, appsFail: false, shown: [], picked: [] });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => screen.unmount());
  jest.restoreAllMocks();
});
beforeAll(async () => {
  // The first load fails, for the first test. After a good one, a failed load keeps the list.
  mockPhone.appsFail = true;
  // Not an import: the module reads the phone when it loads, and imports run before the mocks have their data.
  FlorbSettings = (require('../src/roots') as typeof import('../src/roots')).FlorbSettings;
  await settle();
});

const seed = seedConfig(mockApps);

it('says that the apps did not load at the first start, and makes the starting layout after Try again', async () => {
  await open('');
  expect(allText()).toContain('no apps today');
  expect(mockPhone.json).toBe('');
  await tap('Try again');
  expect(labels()).toContain('Home');
  expect(allText()).toContain('The map of your panes');
});

describe('backup and restore (R14)', () => {
  it('refuses a broken backup with the reason, and changes nothing', async () => {
    await open(seed);
    for (const [text, reason] of [
      ['{', 'not valid JSON'],
      [JSON.stringify({ ...seed, panes: [] }), 'no Home pane'],
      [JSON.stringify({ ...seed, appData: { 'https://appassets.androidplatform.net': { 'pane:home': { items: 7 } } } }), 'grids in it cannot be read'],
    ]) {
      await type('Backup text', text);
      await tap('Restore the pasted backup');
      expect(allText()).toContain(reason);
      expect(layout()).toEqual(seed);
    }
  });

});

describe('restore from a file (R14)', () => {
  it('replaces the layout with the one of the file', async () => {
    await open(seed);
    mockPhone.pickFile = async () => JSON.stringify({ ...seed, panes: seed.panes.slice(0, 1) });
    await tap('Restore from a file…');
    expect(labels()).toEqual(['Home']);
    expect(mockPhone.replaces).toBe('restore');
    expect(allText()).toContain('The layout from before is under Earlier layouts');
  });

  it('changes nothing for a wrong file or no file, and says why', async () => {
    await open(seed);
    for (const [pickFile, reason] of [
      [async () => '<html>', 'not valid JSON'],
      [() => Promise.reject(new Error('The file is not text')), 'Not restored: The file is not text'],
    ] as const) {
      mockPhone.pickFile = pickFile;
      await tap('Restore from a file…');
      expect(allText()).toContain(reason);
    }
    await tap('Close the message');
    mockPhone.pickFile = async () => '';
    await tap('Restore from a file…');
    expect(allText()).not.toContain('Not restored');
    expect(layout()).toEqual(seed);
  });
});

describe('remote control', () => {
  it('never saves the address of the first render over the stored one that loads later', async () => {
    mockPhone.server = 'https://default.example';
    await open(seed);
    mockPhone.server = 'https://own.example';
    await act(async () => screen.update(<FlorbSettings iconFor="" />));
    await type('Server address', '', 'onEndEditing');
    expect(mockPhone.servers).toEqual([]);
    const field = screen.root.findAll(node => node.props.accessibilityLabel === 'Server address')[0];
    expect(field.props.value).toBe('https://own.example');
    // The same server in other words resets nothing; another one is set once.
    await type('Server address', 'https://OWN.example/');
    await type('Server address', '', 'onEndEditing');
    expect(mockPhone.servers).toEqual([]);
    await type('Server address', 'https://Other.example');
    await type('Server address', '', 'onEndEditing');
    expect(mockPhone.servers).toEqual(['https://other.example']);
  });

  it('says that a wrong server address is not saved', async () => {
    await open(seed);
    await type('Server address', 'ftp://x');
    await type('Server address', '', 'onEndEditing');
    expect(allText()).toContain('Not saved: use an https address.');
  });
});

describe('panes', () => {
  it('removes a pane, and Undo brings it back with its tiles while later changes stay', async () => {
    await open({ ...seed, appData: { 'https://appassets.androidplatform.net': { ...seed.appData['https://appassets.androidplatform.net'], 'pane:second': { items: [] } } } });
    await tap('Apps at 1, 0');
    await tap('Remove pane');
    expect(labels()).not.toContain('Apps');
    expect(mockPhone.json).not.toContain('pane:second');
    const later = { ...layout(), settings: { ...layout().settings, hiddenApps: ['pkg.slack'] } };
    mockPhone.json = JSON.stringify(later);
    await tap('Undo');
    expect(labels()).toContain('Apps');
    expect(mockPhone.json).toContain('pane:second');
    expect(layout().settings.hiddenApps).toEqual(['pkg.slack']);
  });

  it('asks before it removes a pane with Android widgets, because Undo cannot bring those back', async () => {
    const items = [{ id: 'w1', col: 0, row: 0, w: 2, h: 2, widgets: ['a.b/.C'] }];
    const widgets = newAndroidWidgetPane({ x: 2, y: 0 }, 'android');
    await open({ ...seed, panes: [...seed.panes, { ...widgets, appWidgets: { ...widgets.appWidgets, items } }] });
    await tap('Android widgets at 2, 0');
    await tap('Remove pane');
    expect(labels()).toContain('Android widgets');
    const [, message, buttons] = (Alert.alert as jest.Mock).mock.calls[0];
    expect(message).toContain('add and set up each widget again');
    await act(async () => buttons[1].onPress());
    await settle();
    expect(labels()).not.toContain('Android widgets');
  });

  it('keeps the editor open for a pane that it cannot save, also for "hide parts"', async () => {
    await open(seed);
    await tap('Riffle at -3, 0');
    await tap('Edit pane…');
    await type('Address', 'http://riffle.example');
    await tap('Save and hide parts of this pane…');
    expect(mockPhone.picked).toEqual([]);
    expect(allText()).toContain('must start with https://');
    expect(layout()).toEqual(seed);
  });

  it('gives an edit back after Cancel', async () => {
    await open(seed);
    await tap('Riffle at -3, 0');
    await tap('Edit pane…');
    await type('Name', 'Reading');
    await tap('Cancel');
    expect(labels()).toContain('Riffle');
    await tap('Undo');
    await tap('Save');
    expect(labels()).toContain('Reading');
    expect(mockPhone.shown).toEqual(['-3,0']);
  });

  it('saves only what the person changed, so a change from the sync meanwhile stays', async () => {
    await open(seed);
    await tap('Riffle at -3, 0');
    await tap('Edit pane…');
    await type('Name', 'Reading');
    const synced = seed.panes.map(pane => (pane.id === 'riffle' ? { ...pane, at: { x: -4, y: 0 }, desktopMode: true } : pane));
    mockPhone.json = JSON.stringify({ ...seed, panes: synced });
    mockPhone.generation += 1;
    await tap('Save');
    expect(layout().panes.find(pane => pane.id === 'riffle')).toMatchObject({ label: 'Reading', at: { x: -4, y: 0 }, desktopMode: true });
    // The launcher shows the cell where the pane is now.
    expect(mockPhone.shown).toEqual(['-4,0']);
  });

  it('checks a draft and completes the hosts of its address', () => {
    const site = newSitePane('https://example.com/', null, 's');
    expect(site && paneProblem(site)).toBeNull();
    expect(site && paneProblem({ ...site, label: ' ' })).toContain('name');
    expect(site && paneProblem({ ...site, url: 'https://' })).toContain('https://');
    expect(site && finishedPane({ ...site, url: ' https://other.org/ ' })).toMatchObject({ url: 'https://other.org/', appHosts: ['other.org', '*.other.org', 'example.com', '*.example.com'] });
    expect(paneProblem(newWidgetPane({ ...EXAMPLE_WIDGET, hosts: ['not a host'] }, null, 'w'))).toContain('not a host');
    expect(paneProblem(newAndroidWidgetPane(null, 'a'))).toBeNull();
  });
});

describe('first start', () => {
  it('sees that Florb became the Home app when the settings are in front again', async () => {
    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.push(listener as (state: string) => void);
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
    await open(seed);
    await tap('Make Florb my Home app');
    expect(allText()).toContain('Florb is not your Home app');
    mockPhone.isHome = true;
    await act(async () => listeners.forEach(listener => listener('active')));
    expect(allText()).toContain('Florb is your Home app');
    await tap('Switch back to the original launcher');
    expect(allText()).toContain('Android did not open its Home app settings');
  });
});

describe('apps', () => {
  it('renames and hides an app, and says when none matches', async () => {
    await open(seed);
    await type('Name of Slack', 'Work chat');
    await type('Name of Slack', '', 'onEndEditing');
    await settle();
    await tap('Show Slack in the app list');
    expect(layout().settings).toMatchObject({ appLabels: { 'pkg.slack': 'Work chat' }, hiddenApps: ['pkg.slack'] });
    await type('Find an app', 'zzz');
    expect(allText()).toContain('No app has "zzz" in its name');
  });
});

it('gives every control a role and a name for screen readers', async () => {
  await open(seed);
  const unnamed = screen.root
    .findAll(node => typeof node.type === 'string' && node.props.accessible === true && typeof node.props.onClick === 'function')
    .filter(node => node.props.accessibilityRole === undefined || ((node.props.accessibilityLabel ?? '') === '' && textOf(node) === ''));
  expect(unnamed.map(node => textOf(node))).toEqual([]);
});
