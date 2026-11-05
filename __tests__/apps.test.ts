import {
  CorruptFavoritesError,
  favoriteApps,
  filterApps,
  parseFavorites,
  toLauncherApps,
  toggleFavorite,
} from '../src/apps';

const apps = toLauncherApps([
  {
    label: 'Maps',
    packageName: 'com.google.android.apps.maps',
    icon: 'file:///maps.png',
  },
  {
    label: 'calendar',
    packageName: 'com.example.calendar',
    icon: 'file:///cal.png',
  },
  {
    label: 'Camera',
    packageName: 'com.example.camera',
    icon: 'file:///cam.png',
  },
]);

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

describe('filterApps', () => {
  it('matches label or package name, ignoring case and surrounding spaces', () => {
    expect(filterApps(apps, '  CA ').map(app => app.label)).toEqual([
      'calendar',
      'Camera',
    ]);
    expect(filterApps(apps, 'google').map(app => app.label)).toEqual(['Maps']);
  });

  it('returns every app for an empty query', () => {
    expect(filterApps(apps, '   ')).toBe(apps);
  });
});

describe('favorites', () => {
  it('toggles in insertion order', () => {
    const added = toggleFavorite(toggleFavorite([], 'b'), 'a');
    expect(added).toEqual(['b', 'a']);
    expect(toggleFavorite(added, 'b')).toEqual(['a']);
  });

  it('keeps user order and skips uninstalled apps', () => {
    const result = favoriteApps(apps, [
      'com.example.camera',
      'gone.app',
      'com.example.calendar',
    ]);
    expect(result.map(app => app.label)).toEqual(['Camera', 'calendar']);
  });

  it('parses stored favorites and rejects corrupt data', () => {
    expect(parseFavorites(null)).toEqual([]);
    expect(parseFavorites('["a","b","a"]')).toEqual(['a', 'b']);
    expect(() => parseFavorites('{')).toThrow(CorruptFavoritesError);
    expect(() => parseFavorites('[1]')).toThrow(CorruptFavoritesError);
    expect(() => parseFavorites('{"a":1}')).toThrow(CorruptFavoritesError);
  });
});
