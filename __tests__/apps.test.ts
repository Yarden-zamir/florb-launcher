import { shareableApps, toLauncherApps } from '../src/apps';

describe('toLauncherApps', () => {
  it('sorts case-insensitively and drops invalid or duplicate entries', () => {
    const result = toLauncherApps([
      { label: 'Zed', packageName: 'z.app', icon: 'file:///z.png' },
      { label: 'alpha', packageName: 'a.app', icon: 'file:///a.png' },
      { label: 'Alpha copy', packageName: 'a.app', icon: '' },
      { label: 'No package' },
      null,
      'junk',
      { packageName: 'no.label' },
    ]);
    expect(result.map(app => app.packageName)).toEqual([
      'a.app',
      'no.label',
      'z.app',
    ]);
    expect(result[1]).toEqual({
      label: 'no.label',
      packageName: 'no.label',
      icon: '',
    });
  });
});

describe('apps of the private space', () => {
  it('never leave the phone; every other app does', () => {
    const apps = toLauncherApps([
      { label: 'Bank', packageName: 'com.bank.12', icon: '', private: true, updated: 5 },
      { label: 'Chat', packageName: 'com.chat.10', icon: '', private: false, updated: 6 },
    ]);
    expect(apps[0]).toEqual({ label: 'Bank', packageName: 'com.bank.12', icon: '', private: true, updated: 5 });
    expect(shareableApps(apps).map(app => app.packageName)).toEqual(['com.chat.10']);
  });
});
