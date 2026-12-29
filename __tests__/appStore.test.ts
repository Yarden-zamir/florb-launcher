/** The app list of src/store.ts over the native calls: README R86 needs that a failed read never looks like uninstalls. */
const mockCalls: Array<{ resolve: (json: string) => void; reject: (error: Error) => void }> = [];
jest.mock('../specs/NativeFlorb', () => ({
  __esModule: true,
  default: { installedApps: () => new Promise<string>((resolve, reject) => mockCalls.push({ resolve, reject })) },
}));

import { DeviceEventEmitter } from 'react-native';
import { subscribeApps, type AppsState } from '../src/store';

const list = (...names: string[]) => JSON.stringify(names.map(packageName => ({ packageName, label: packageName, icon: '' })));
const settle = () => new Promise<void>(resolve => setImmediate(() => resolve()));

it('keeps the last list after a failed read, and drops an answer that a newer read overtook', async () => {
  let state: AppsState = { kind: 'loading' };
  subscribeApps(next => {
    state = next;
  });
  mockCalls[0].resolve(list('com.a', 'com.b'));
  await settle();
  const first = state;
  expect(first).toMatchObject({ kind: 'ready', apps: [{ packageName: 'com.a' }, { packageName: 'com.b' }] });

  DeviceEventEmitter.emit('florbAppsChanged');
  mockCalls[1].reject(new Error('no answer'));
  await settle();
  expect(state).toBe(first);

  DeviceEventEmitter.emit('florbAppsChanged');
  DeviceEventEmitter.emit('florbAppsChanged');
  mockCalls[3].resolve(list('com.a', 'com.c'));
  mockCalls[2].resolve(list('com.a'));
  await settle();
  expect(state).toMatchObject({ kind: 'ready', apps: [{ packageName: 'com.a' }, { packageName: 'com.c' }] });
});
