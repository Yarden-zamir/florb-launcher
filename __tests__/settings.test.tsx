/** The settings screens with the native side in memory: what a person taps, and what the layout is after it. */
import React from 'react';
import { Alert, AppState, DeviceEventEmitter, Share } from 'react-native';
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
  storage: new Map<string, string>(),
  storageFails: false,
  isHome: false,
  appsFail: false,
  shown: [] as string[],
  picked: [] as string[],
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockPhone.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (mockPhone.storageFails) {
        throw new Error('disk full');
      }
      mockPhone.storage.set(key, value);
    },
  },
}));

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const mockRemote = {
  status: { kind: 'off' } as object,
  /** The kept layout at the time of the choice. */
  chosen: [] as unknown[],
};
jest.mock('../src/remote/runtime', () => ({
  startRemote: () => {},
  useRemote: () => ({ settings: { enabled: true, server: 'https://a.example', diagnostics: true }, status: mockRemote.status, live: false }),
  setRemoteServer: () => false,
  chooseLayout: async (side: string) => mockRemote.chosen.push([side, mockPhone.storage.get('florb.keptLayout.v1')]),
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
    setConfig: async (json: string, base: number) => {
      if (base !== mockPhone.generation) {
        return JSON.stringify({ outcome: 'changed', generation: mockPhone.generation });
      }
      mockPhone.json = json;
      mockPhone.generation += 1;
      return JSON.stringify({ outcome: 'stored', generation: mockPhone.generation });
    },
    getFocus: () => JSON.stringify({ mode: null, allowAppsUntil: null, byHand: false, missing: [] }),
    setLauncherApps: () => {},
    showPage: (x: number, y: number) => mockPhone.shown.push(`${x},${y}`),
    pickElements: (id: string) => mockPhone.picked.push(id),
    missingPackages: async () => '[]',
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
    DeviceEventEmitter.emit('florbConfigChanged');
    screen = create(<FlorbSettings />);
  });
  await settle();
}

beforeEach(() => {
  Object.assign(mockPhone, { storageFails: false, isHome: false, appsFail: false, shown: [], picked: [] });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => screen.unmount());
  jest.restoreAllMocks();
});
beforeAll(() => {
  // Not an import: the module reads the phone when it loads, and imports run before the mocks have their data.
  FlorbSettings = (require('../src/roots') as typeof import('../src/roots')).FlorbSettings;
});

const seed = seedConfig(mockApps);

describe('backup and restore (R14)', () => {
  it('refuses a broken backup with the reason, and changes nothing', async () => {
    await open(seed);
    for (const [text, reason] of [
      ['{', 'not valid JSON'],
      [JSON.stringify({ ...seed, panes: [] }), 'no Home pane'],
      [JSON.stringify({ ...seed, appData: { 'https://appassets.androidplatform.net': { 'pane:home': { items: 7 } } } }), 'grids in it cannot be read'],
    ]) {
      await type('Backup text', text);
      await tap('Restore this backup');
      expect(allText()).toContain(reason);
      expect(layout()).toEqual(seed);
    }
  });

  it('keeps the layout from before a restore, and puts it back', async () => {
    await open(seed);
    await type('Backup text', JSON.stringify({ ...seed, panes: seed.panes.slice(0, 1) }));
    await tap('Restore this backup');
    expect(labels()).toEqual(['Home']);
    const back = screen.root.findAll(node => typeof node.props.onPress === 'function' && textOf(node).startsWith('Put back the layout from before the restore'))[0];
    await act(async () => back.props.onPress());
    await settle();
    expect(layout()).toEqual(seed);
  });

  it('replaces nothing when the phone cannot keep the old layout', async () => {
    await open(seed);
    mockPhone.storageFails = true;
    await tap('Reset to the starting layout');
    await type('Backup text', JSON.stringify({ ...seed, panes: seed.panes.slice(0, 1) }));
    await tap('Restore this backup');
    expect(layout()).toEqual(seed);
    expect(Alert.alert).toHaveBeenCalledWith('The layout did not change', expect.stringContaining('disk full'));
  });

  it('offers restore and reset, and the stored text, for a layout that it cannot read (R67)', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open('{"version":1}');
    expect(allText()).toContain('Florb cannot read the launcher layout');
    await tap('Share backup');
    expect(share).toHaveBeenCalledWith({ message: '{"version":1}' });
    await tap('Reset to the starting layout');
    expect(labels()).toContain('Home');
    expect(JSON.parse(mockPhone.storage.get('florb.keptLayout.v1') ?? '')).toMatchObject({ json: '{"version":1}', before: 'the reset' });
  });
});

describe('remote control', () => {
  it('keeps the layout of this phone before it takes the online one', async () => {
    mockRemote.status = { kind: 'choose', online: { revision: 3, by: 'agent' } };
    await open(seed);
    await tap('Use the online layout');
    expect(mockRemote.chosen).toEqual([['online', expect.stringContaining('Riffle')]]);
    mockRemote.status = { kind: 'off' };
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
  it('says that the apps did not load, and makes the starting layout after Try again', async () => {
    const { refreshApps } = require('../src/store') as typeof import('../src/store');
    mockPhone.appsFail = true;
    await act(async () => refreshApps());
    await open('');
    expect(allText()).toContain('no apps today');
    expect(mockPhone.json).toBe('');
    mockPhone.appsFail = false;
    await tap('Try again');
    expect(labels()).toContain('Home');
    expect(allText()).toContain('The map of your panes');
  });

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
