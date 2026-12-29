import { toLauncherApps } from '../src/apps';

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
