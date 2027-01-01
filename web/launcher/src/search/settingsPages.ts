/** The settings pages that search finds (README R54). */
import { SEARCH_LIMITS, type SettingEntry } from './results';

/** Settings pages that search finds, with the words that find them besides the title. */
export const SETTING_ENTRIES: ReadonlyArray<SettingEntry & { readonly words: string }> = [
  { id: 'wifi', title: 'Wi-Fi', words: 'wifi wireless internet network hotspot', target: { kind: 'android', page: 'wifi' } },
  { id: 'bluetooth', title: 'Bluetooth', words: 'bt pair headphones earbuds', target: { kind: 'android', page: 'bluetooth' } },
  { id: 'battery', title: 'Battery', words: 'power saver charge charging', target: { kind: 'android', page: 'battery' } },
  { id: 'display', title: 'Display', words: 'screen brightness dark theme font size timeout rotate', target: { kind: 'android', page: 'display' } },
  { id: 'sound', title: 'Sound and vibration', words: 'volume ringtone vibrate do not disturb dnd', target: { kind: 'android', page: 'sound' } },
  { id: 'notifications', title: 'Notifications', words: 'alerts', target: { kind: 'android', page: 'notifications' } },
  { id: 'apps', title: 'Apps', words: 'applications installed', target: { kind: 'android', page: 'apps' } },
  { id: 'defaultApps', title: 'Default apps', words: 'browser home launcher phone sms', target: { kind: 'android', page: 'defaultApps' } },
  { id: 'location', title: 'Location', words: 'gps', target: { kind: 'android', page: 'location' } },
  { id: 'security', title: 'Security', words: 'lock screen fingerprint face unlock pin password', target: { kind: 'android', page: 'security' } },
  { id: 'privacy', title: 'Privacy', words: 'permissions', target: { kind: 'android', page: 'privacy' } },
  { id: 'storage', title: 'Storage', words: 'space disk memory', target: { kind: 'android', page: 'storage' } },
  { id: 'date', title: 'Date and time', words: 'clock timezone time zone', target: { kind: 'android', page: 'date' } },
  { id: 'language', title: 'Languages and input', words: 'keyboard locale', target: { kind: 'android', page: 'language' } },
  { id: 'accessibility', title: 'Accessibility', words: 'talkback', target: { kind: 'android', page: 'accessibility' } },
  { id: 'network', title: 'Network and internet', words: 'mobile data sim cellular', target: { kind: 'android', page: 'network' } },
  { id: 'airplane', title: 'Airplane mode', words: 'flight', target: { kind: 'android', page: 'airplane' } },
  { id: 'nfc', title: 'NFC', words: 'contactless pay', target: { kind: 'android', page: 'nfc' } },
  { id: 'vpn', title: 'VPN', words: '', target: { kind: 'android', page: 'vpn' } },
  { id: 'cast', title: 'Cast', words: 'screen mirror chromecast', target: { kind: 'android', page: 'cast' } },
  { id: 'nightLight', title: 'Night light', words: 'blue eye comfort', target: { kind: 'android', page: 'nightLight' } },
  { id: 'developer', title: 'Developer options', words: 'adb usb debugging', target: { kind: 'android', page: 'developer' } },
  { id: 'about', title: 'About phone', words: 'device info model android version', target: { kind: 'android', page: 'about' } },
  { id: 'all', title: 'Android settings', words: 'system', target: { kind: 'android', page: 'all' } },
  { id: 'florb', title: 'Florb settings', words: 'launcher home panes icons', target: { kind: 'florb' } },
  { id: 'search', title: 'Search settings', words: 'sources', target: { kind: 'search' } },
];

/** Settings pages whose title or words have a word that starts with the query (2 characters or more). */
export function searchSettingPages(query: string): ReadonlyArray<SettingEntry> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle.length < 2) {
    return [];
  }
  return SETTING_ENTRIES.filter(entry => ` ${entry.title.toLocaleLowerCase().split('-').join(' ')} ${entry.title.toLocaleLowerCase()} ${entry.words}`.includes(` ${needle}`))
    .slice(0, SEARCH_LIMITS.settings)
    .map(({ id, title, target }) => ({ id, title, target }));
}
