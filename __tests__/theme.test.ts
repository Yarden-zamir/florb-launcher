import { DEFAULT_GRID, parseGridSettings } from '../web/launcher/src/model';
import { themeVars } from '../web/launcher/src/theme';

const palette = { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' };

describe('colours from the wallpaper', () => {
  it("keeps Florb's colours when the setting is fixed or the phone has no palette", () => {
    expect(themeVars({ lightWallpaper: false, palette }, 'fixed')).toBeNull();
    expect(themeVars({ lightWallpaper: false, palette: null }, 'wallpaper')).toBeNull();
  });

  it('takes accents from the light tones and panels from the dark tone', () => {
    const vars = themeVars({ lightWallpaper: true, palette }, 'wallpaper');
    expect(vars?.['--accent']).toBe('#b4c5ff');
    expect(vars?.['--panel']).toContain('#1a1b21');
    expect(vars?.['--folder']).toContain('#b4c5ff');
  });

  it('reads grid settings without the setting as fixed', () => {
    const stored: Record<string, unknown> = { ...DEFAULT_GRID };
    delete stored.colors;
    expect(parseGridSettings(stored).colors).toBe('fixed');
    expect(() => parseGridSettings({ ...DEFAULT_GRID, colors: 'rainbow' })).toThrow('colors');
  });
});
