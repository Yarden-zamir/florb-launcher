import { badgeFor } from '../web/launcher/src/badges';
import { DEFAULT_GRID, parseGridSettings } from '../web/launcher/src/model';

const state = { access: true, counts: { 'com.chat': 2, 'com.mail': 150 } };

describe('notification dots', () => {
  it('shows nothing without access, when off, or without notifications', () => {
    expect(badgeFor({ ...state, access: false }, 'count', ['com.chat'])).toBeNull();
    expect(badgeFor(state, 'off', ['com.chat'])).toBeNull();
    expect(badgeFor(state, 'count', ['com.quiet'])).toBeNull();
  });

  it('shows a plain dot, or the count with a cap, and adds up the apps of a folder', () => {
    expect(badgeFor(state, 'dot', ['com.chat'])).toBe('');
    expect(badgeFor(state, 'count', ['com.chat', 'com.quiet'])).toBe('2');
    expect(badgeFor(state, 'count', ['com.chat', 'com.mail'])).toBe('99+');
  });

  it('keeps dots on for grid settings that do not name them, and refuses an unknown style', () => {
    const stored: Record<string, unknown> = { ...DEFAULT_GRID };
    delete stored.notificationDots;
    expect(parseGridSettings(stored).notificationDots).toBe('dot');
    expect(() => parseGridSettings({ ...DEFAULT_GRID, notificationDots: 'loud' })).toThrow('notificationDots');
  });
});
