/** Icon loads that finish out of order (src/icons.ts): the launcher must get the newest app list with its icons. */
type Load = { readonly resolve: (json: string) => void };
const mockLoads: Load[] = [];
const mockSent: string[] = [];
const mockPhone = { apps: '[]', config: '', generation: 1 };
jest.mock('../specs/NativeFlorb', () => ({
  __esModule: true,
  default: {
    installedApps: async () => mockPhone.apps,
    readConfig: () => ({ generation: mockPhone.generation, json: mockPhone.config }),
    getFocus: () => JSON.stringify({ mode: null, allowAppsUntil: null, byHand: false, missing: [] }),
    listIconPacks: async () => '[]',
    loadIconPack: () => new Promise<string>(resolve => mockLoads.push({ resolve })),
    setLauncherApps: (json: string) => mockSent.push(json),
  },
}));

import { DeviceEventEmitter } from 'react-native';
import { reloadIcons } from '../src/icons';
import { startLauncherApps } from '../src/launcherApps';
import { seedConfig } from '../src/seed';

const settle = () => new Promise<void>(resolve => setImmediate(() => resolve()));
const pack = (icon: string) => JSON.stringify({ icons: { 'com.a': `file:///${icon}.png` }, fallback: {}, live: {} });
const sent = () => (JSON.parse(mockSent.at(-1) ?? '[]') as Array<{ label: string; icon: string }>).map(app => [app.label, app.icon]);
async function phoneHas(label: string): Promise<void> {
  mockPhone.apps = JSON.stringify([{ packageName: 'com.a', label, icon: '' }]);
  DeviceEventEmitter.emit('florbAppsChanged');
  await settle();
}

async function names(appLabels: Record<string, string>): Promise<void> {
  const seed = seedConfig([]);
  mockPhone.config = JSON.stringify({ ...seed, settings: { ...seed.settings, iconPack: 'florb:test', iconPackSources: {}, appLabels } });
  mockPhone.generation += 1;
  DeviceEventEmitter.emit('florbConfigChanged', { local: true });
  await settle();
}

it('drops the load of an older app list that finishes last, so a rename still reaches the launcher', async () => {
  await names({});
  mockPhone.apps = JSON.stringify([{ packageName: 'com.a', label: 'One', icon: '' }]);
  startLauncherApps();
  await settle();
  await phoneHas('Two');
  await phoneHas('Three');
  const [first, second, third] = mockLoads.slice(-3);
  second.resolve(pack('second'));
  await settle();
  // Not the newest list yet: nothing goes to the launcher.
  expect(mockSent).toEqual([]);
  third.resolve(pack('third'));
  await settle();
  expect(sent()).toEqual([['Three', 'file:///third.png']]);
  first.resolve(pack('first'));
  await settle();
  expect(sent()).toEqual([['Three', 'file:///third.png']]);
  // The same pack and app list: no new load, so the icons must still count as ready for this list.
  await names({ 'com.a': 'Mine' });
  expect(sent()).toEqual([['Mine', 'file:///third.png']]);
});

it('drops an older load of the same pack and app list, after the pack was imported again', async () => {
  await names({});
  await phoneHas('Four');
  mockLoads.at(-1)?.resolve(pack('fourth'));
  await settle();
  expect(sent()).toEqual([['Four', 'file:///fourth.png']]);

  reloadIcons();
  reloadIcons();
  const [old, newest] = mockLoads.slice(-2);
  newest.resolve(pack('new'));
  await settle();
  old.resolve(pack('old'));
  await settle();
  expect(sent()).toEqual([['Four', 'file:///new.png']]);
});
