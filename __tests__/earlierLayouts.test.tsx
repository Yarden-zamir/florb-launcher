/** README R14, R67, R91 on the settings screen: every way out of a layout works, also of one that the phone cannot read. */
import React from 'react';
import { Alert, DeviceEventEmitter } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { validateConfig } from '../src/config';
import { seedConfig } from '../src/seed';

const mockApps = [{ label: 'Chrome', packageName: 'pkg.chrome', icon: '' }];
/** The native side in memory. It refuses a replacement when `copyFails`, like LayoutOwner. */
const mockPhone = { json: '', generation: 1, copies: [] as { id: string; at: number; reason: string; version: number; json: string }[], copyFails: false, signIns: 0, shared: [] as string[], shareFails: false };

jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../src/remote/runtime', () => ({
  startRemote: () => {},
  useRemote: () => ({ settings: { enabled: true, server: 'https://a.example', diagnostics: true }, status: { kind: 'signed-out' }, live: false }),
  signIn: () => {
    mockPhone.signIns += 1;
  },
}));
jest.mock('../src/launcher', () => ({ loadApps: async () => mockApps, watchAppChanges: () => () => {}, isDefaultHome: async () => true }));
jest.mock('../specs/NativeFlorb', () => ({
  __esModule: true,
  default: {
    readConfig: () => ({ generation: mockPhone.generation, json: mockPhone.json }),
    setConfig: async (json: string, base: number, replaces: string) => {
      if (base !== mockPhone.generation) {
        return JSON.stringify({ outcome: 'changed', generation: mockPhone.generation });
      }
      if (replaces !== '') {
        if (mockPhone.copyFails) {
          return JSON.stringify({ outcome: 'refused', message: 'The layout of now could not be copied, so it did not change: no space' });
        }
        mockPhone.copies.unshift({ id: `copy-${mockPhone.copies.length}`, at: 1_798_000_000_000, reason: replaces, version: 37, json: mockPhone.json });
      }
      mockPhone.json = json;
      mockPhone.generation += 1;
      return JSON.stringify({ outcome: 'stored', generation: mockPhone.generation });
    },
    listLayoutCopies: async () => JSON.stringify(mockPhone.copies),
    readLayoutCopy: async (id: string) => mockPhone.copies.find(copy => copy.id === id)?.json,
    shareLayout: async (id: string) => {
      if (mockPhone.shareFails) {
        throw new Error('no app takes the file');
      }
      mockPhone.shared.push(id === '' ? mockPhone.json : mockPhone.copies.find(copy => copy.id === id)?.json ?? 'missing');
    },
    getFocus: () => JSON.stringify({ mode: null, allowAppsUntil: null, byHand: false, missing: [] }),
    setLauncherApps: () => {},
    missingPackages: async () => '[]',
    listIconPacks: async () => '[]',
    clearLauncherBundle: async () => mockBundle,
    launcherBundleStatus: async () => mockBundle,
  },
}));
const mockBundle = JSON.stringify({ active: null, serving: 'apk', pending: false, refused: null, otherApp: null });

// After the mocks: these modules read the layout when they load.
const { FlorbSettings } = require('../src/roots') as typeof import('../src/roots');
const { applyRemoteConfig, onLocalConfigChange, updateConfig } = require('../src/store') as typeof import('../src/store');

const BROKEN = '{"version":1, "id":9007199254740993}';
const settle = () => act(async () => new Promise<void>(done => setTimeout(done, 0)));
let screen: ReactTestRenderer;

const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
async function tap(name: string | RegExp) {
  const matches = (text: unknown) => typeof text === 'string' && (typeof name === 'string' ? text === name : name.test(text));
  const [button] = screen.root.findAll(node => typeof node.props.onPress === 'function' && (matches(node.props.accessibilityLabel) || matches(textOf(node))));
  if (button === undefined) {
    throw new Error(`Nothing to tap: ${name}. The screen says: ${textOf(screen.root)}`);
  }
  await act(async () => button.props.onPress());
  await settle();
}

async function open(json: string) {
  Object.assign(mockPhone, { json, generation: mockPhone.generation + 1, copies: [], copyFails: false, signIns: 0, shared: [], shareFails: false });
  await act(async () => {
    DeviceEventEmitter.emit('florbConfigChanged', { local: true });
    screen = create(<FlorbSettings />);
  });
  await settle();
}

const seed = validateConfig(seedConfig(mockApps));

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => screen.unmount());
  jest.restoreAllMocks();
});

it('a layout that the phone cannot read: share its exact text, sign in, reset, and get it back as text', async () => {
  await open(BROKEN);
  expect(textOf(screen.root)).toContain('Florb cannot read the launcher layout');
  await tap('Share backup');
  expect(mockPhone.shared).toEqual([BROKEN]);
  mockPhone.shareFails = true;
  await tap('Share backup');
  expect(textOf(screen.root)).toContain('Not shared: no app takes the file');
  mockPhone.shareFails = false;
  await tap('Sign in');
  expect(mockPhone.signIns).toBe(1);

  await tap('Reset to the starting layout');
  expect(JSON.parse(mockPhone.json)).toMatchObject({ version: 2 });
  expect(mockPhone.copies).toMatchObject([{ reason: 'restore', json: BROKEN }]);
  // The normal settings show now, with the broken text under Earlier layouts.
  await tap(/^Share the layout of /);
  expect(mockPhone.shared).toEqual([BROKEN, BROKEN]);
  const now = mockPhone.json;
  await tap(/^Restore the layout of /);
  expect(textOf(screen.root)).toContain('Not restored');
  expect(mockPhone.json).toBe(now);
});

it('restores an earlier layout, and keeps the layout of now first', async () => {
  await open(JSON.stringify(seed));
  const online = { ...seed, settings: { ...seed.settings, hiddenApps: ['online'] } };
  await act(async () => {
    expect(await applyRemoteConfig(online, mockPhone.generation, false)).toBe('stored');
  });
  await settle();
  expect(mockPhone.copies).toMatchObject([{ reason: 'server', json: JSON.stringify(seed) }]);
  expect(textOf(screen.root)).toContain('Before an update from the sync server');
  await tap(/^Restore the layout of /);
  expect(JSON.parse(mockPhone.json)).toEqual(seed);
  expect(mockPhone.copies.map(copy => [copy.reason, copy.json])).toEqual([['restore', JSON.stringify(online)], ['server', JSON.stringify(seed)]]);
});

it('says why nothing changed when the phone cannot keep the copy; an edit makes none', async () => {
  await open(JSON.stringify(seed));
  mockPhone.copyFails = true;
  await tap('Reset to the starting layout');
  expect(Alert.alert).toHaveBeenCalledWith('The layout did not change', expect.stringContaining('could not be copied'));
  expect(mockPhone.json).toBe(JSON.stringify(seed));
  await expect(applyRemoteConfig({ ...seed, panes: [...seed.panes].reverse() }, mockPhone.generation, true)).rejects.toThrow('could not be copied');
  await act(async () => {
    expect(await updateConfig(config => ({ ...config, settings: { ...config.settings, hiddenApps: ['x'] } }))).toBe(true);
  });
  expect(mockPhone.copies).toEqual([]);
});

it('sends a native change to the sync, not the way back after a write that the disk did not take (R91)', () => {
  const changed = jest.fn();
  const stop = onLocalConfigChange(changed);
  DeviceEventEmitter.emit('florbConfigChanged', { local: false });
  expect(changed).not.toHaveBeenCalled();
  DeviceEventEmitter.emit('florbConfigChanged', { local: true });
  expect(changed).toHaveBeenCalledTimes(1);
  stop();
});
