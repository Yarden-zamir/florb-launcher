/**
 * The profiles in the app list (README R90): the personal apps first, then one section per profile with its header.
 * Plain TypeScript without DOM types: the tests use it.
 */
import type { AppEntry, Profile } from './protocol';

/** The profile number in an app's key: `com.app.10` and `com.app.10.<screen>` give 10, `com.app` gives 0 (AppKey.kt). */
export function profileOf(packageName: string): number {
  const part = packageName.split('.').find(each => each >= '0' && each < ':');
  return part === undefined ? 0 : Number(part);
}

export type Section = { readonly profile: Profile; readonly title: string; readonly button: string | null; readonly apps: ReadonlyArray<AppEntry> };

const TITLES: { readonly [K in Profile['kind']]: string } = { work: 'Work', clone: 'Cloned apps', private: 'Private space', other: 'Other profile' };

/** What the button of the header does now. Cloned apps never pause on their own, so they have none. */
function buttonOf({ kind, paused }: Profile): string | null {
  switch (kind) {
    case 'private':
      return paused ? 'Unlock' : 'Lock';
    case 'work':
    case 'other':
      return paused ? 'Resume' : 'Pause';
    case 'clone':
      return null;
  }
}

/**
 * `apps`, in their order, as the personal apps and a section per profile; the private space is the last one. A locked
 * private space has no apps and keeps its header. An app whose profile the phone did not name still shows, in a section
 * without a button.
 */
export function byProfile(apps: ReadonlyArray<AppEntry>, profiles: ReadonlyArray<Profile>): { readonly personal: ReadonlyArray<AppEntry>; readonly sections: ReadonlyArray<Section> } {
  const groups = new Map<number, AppEntry[]>();
  for (const app of apps) {
    const id = profileOf(app.packageName);
    groups.set(id, [...(groups.get(id) ?? []), app]);
  }
  const unnamed = [...groups.keys()].filter(id => id !== 0 && !profiles.some(profile => profile.id === id));
  const sections = [
    ...profiles.map(profile => ({ profile, title: TITLES[profile.kind], button: buttonOf(profile), apps: groups.get(profile.id) ?? [] })),
    ...unnamed.map(id => ({ profile: { id, kind: 'other' as const, paused: false }, title: TITLES.other, button: null, apps: groups.get(id) ?? [] })),
  ];
  return {
    personal: groups.get(0) ?? [],
    sections: sections
      .filter(section => section.button !== null || section.apps.length > 0)
      .sort((a, b) => Number(a.profile.kind === 'private') - Number(b.profile.kind === 'private')),
  };
}
