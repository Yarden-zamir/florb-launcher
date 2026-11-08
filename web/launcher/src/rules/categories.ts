/** App categories for rules: Android's category of an app, else a built-in category for common apps that have none. */
import type { AppCategory, AppEntry } from '../protocol';

export const CATEGORY_LABELS: Readonly<Record<AppCategory, string>> = {
  game: 'Games',
  audio: 'Music & audio',
  video: 'Video',
  image: 'Photos',
  social: 'Social',
  news: 'News',
  maps: 'Maps & navigation',
  productivity: 'Productivity',
  accessibility: 'Accessibility',
};

/**
 * Common apps that declare no category. Known limit: a short list by package name; an app outside it with no category
 * of its own matches no category. Revisit when people ask for more: let a tag stand in, or grow this list.
 */
const BUILT_IN: Readonly<Record<string, AppCategory>> = {
  'com.whatsapp': 'social',
  'org.telegram.messenger': 'social',
  'org.thoughtcrime.securesms': 'social',
  'com.facebook.katana': 'social',
  'com.facebook.orca': 'social',
  'com.instagram.android': 'social',
  'com.twitter.android': 'social',
  'com.reddit.frontpage': 'social',
  'com.discord': 'social',
  'com.linkedin.android': 'social',
  'com.zhiliaoapp.musically': 'social',
  'com.google.android.apps.maps': 'maps',
  'com.waze': 'maps',
  'net.osmand': 'maps',
  'net.osmand.plus': 'maps',
  'com.ubercab': 'maps',
  'com.moovit.android': 'maps',
  'com.spotify.music': 'audio',
  'com.google.android.apps.youtube.music': 'audio',
  'com.google.android.youtube': 'video',
  'com.netflix.mediaclient': 'video',
  'com.google.android.apps.photos': 'image',
  'com.google.android.GoogleCamera': 'image',
  'com.google.android.gm': 'productivity',
  'com.google.android.calendar': 'productivity',
  'com.google.android.keep': 'productivity',
  'com.google.android.apps.docs': 'productivity',
  'com.google.android.apps.docs.editors.docs': 'productivity',
  'com.google.android.apps.docs.editors.sheets': 'productivity',
  'com.microsoft.office.outlook': 'productivity',
  'com.microsoft.teams': 'productivity',
  'com.Slack': 'productivity',
  'com.todoist': 'productivity',
  'md.obsidian': 'productivity',
  'notion.id': 'productivity',
  'com.google.android.apps.magazines': 'news',
};

/** The category of an app: Android's, else the built-in one, else null. */
export function categoryOf(app: Pick<AppEntry, 'packageName' | 'category'>): AppCategory | null {
  return app.category ?? BUILT_IN[app.packageName] ?? null;
}
