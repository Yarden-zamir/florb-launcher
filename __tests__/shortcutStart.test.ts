import { parseAppShortcuts, parseShortcutStart } from '../web/launcher/src/protocol';

describe('shortcut replies of the phone (R63)', () => {
  it('reads what opened, and rejects other shapes', () => {
    expect(parseShortcutStart({ opened: 'contact', notHome: true })).toEqual({ opened: 'contact', notHome: true });
    expect(() => parseShortcutStart({ opened: 'browser', notHome: false })).toThrow(TypeError);
    expect(() => parseShortcutStart({ opened: 'app' })).toThrow(TypeError);
    expect(() => parseShortcutStart(null)).toThrow(TypeError);
  });

  it('keeps the contact of a shortcut only as a key of the allowed size', () => {
    const shortcut = { packageName: 'com.google.android.contacts', id: '0r1', label: 'Dana' };
    expect(parseAppShortcuts([{ ...shortcut, contactKey: '0r1' }])).toEqual([{ ...shortcut, contactKey: '0r1' }]);
    expect(parseAppShortcuts([shortcut])).toEqual([shortcut]);
    expect(() => parseAppShortcuts([{ ...shortcut, contactKey: '' }])).toThrow(TypeError);
    expect(() => parseAppShortcuts([{ ...shortcut, contactKey: 'x'.repeat(1001) }])).toThrow(TypeError);
  });
});
