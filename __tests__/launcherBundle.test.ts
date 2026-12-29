/** README R39: the newest address of the layout wins, in any order in which downloads end. */
import type { Config } from '../src/config';

const mockCalls: string[] = [];
/** Downloads that wait until the test ends them. */
const mockDownloads: { address: string; end: (text: string) => void; fail: (problem: Error) => void }[] = [];
let mockSend: (config: Pick<Config, 'settings'>) => void = () => {};

jest.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => {} }) } }));
jest.mock('../src/download', () => ({
  downloadText: (address: string) => new Promise<string>((end, fail) => mockDownloads.push({ address, end, fail })),
}));
jest.mock('../specs/NativeFlorb', () => {
  const status = JSON.stringify({ active: null, serving: 'apk', pending: false, refused: null, otherApp: null });
  const record = (call: string) => {
    mockCalls.push(call);
    return Promise.resolve(status);
  };
  return { __esModule: true, default: { installLauncherBundle: (address: string, text: string) => record(`install ${address} ${text}`), clearLauncherBundle: () => record('clear'), launcherBundleStatus: async () => status } };
});
jest.mock('../src/store', () => ({
  createStore: <T>(value: T) => ({ get: () => value, set: (next: T) => (value = next), subscribe: () => () => {} }),
  subscribeConfig: (listener: (state: object) => void) => {
    mockSend = config => listener({ kind: 'ready', config });
  },
}));

const { checkLauncherBundleAgain, watchLauncherBundle } = require('../src/launcherBundle') as typeof import('../src/launcherBundle');
const settle = () => new Promise<void>(done => setTimeout(done, 0));
const name = (launcherBundle?: string) => mockSend({ settings: { launcherBundle } as Config['settings'] });

beforeAll(() => watchLauncherBundle());
beforeEach(async () => {
  name('https://start.example');
  mockDownloads.forEach(each => each.fail(new Error('over')));
  await settle();
  mockCalls.length = 0;
  mockDownloads.length = 0;
});

it('installs only the newest download when an older one of the same address ends last', async () => {
  checkLauncherBundleAgain();
  checkLauncherBundleAgain();
  mockDownloads[1].end('new');
  await settle();
  mockDownloads[0].end('old');
  await settle();
  expect(mockCalls).toEqual(['install https://start.example new']);
});

it('installs nothing after the layout named no bundle, and the first of A, B, A never counts', async () => {
  name('https://a.example');
  name(undefined);
  mockDownloads[0].end('late');
  await settle();
  expect(mockCalls).toEqual(['clear']);

  name('https://a.example');
  name('https://b.example');
  name('https://a.example');
  mockDownloads[1].end('first a');
  mockDownloads[2].end('b');
  await settle();
  expect(mockCalls).toEqual(['clear']);
  mockDownloads[3].end('second a');
  await settle();
  expect(mockCalls).toEqual(['clear', 'install https://a.example second a']);
});
