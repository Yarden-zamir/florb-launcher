import { byProfile, profileOf } from '../web/launcher/src/profiles';
import type { AppEntry, Profile } from '../web/launcher/src/protocol';

const app = (packageName: string): AppEntry => ({ packageName, label: packageName, icon: '', ownIcon: '', hidden: false });
const work: Profile = { id: 10, kind: 'work', paused: false };
const space: Profile = { id: 12, kind: 'private', paused: false };
const shape = (apps: string[], profiles: Profile[]) => {
  const { personal, sections } = byProfile(apps.map(app), profiles);
  return [personal.map(each => each.packageName), ...sections.map(section => [section.title, section.button, section.apps.map(each => each.packageName)])];
};

it('reads the profile of a key like AppKey.kt', () => {
  expect(['com.app', 'com.a1.b2', 'com.app.10', 'com.app.0.1a2b3c4d', 'com.app.10.1a2b3c4d'].map(profileOf)).toEqual([0, 0, 10, 0, 10]);
});

it('puts personal apps first, second screens among them, then each profile, the private space last', () => {
  expect(shape(['com.a.12', 'com.a.10', 'com.a', 'com.a.0.1a2b3c4d'], [space, work])).toEqual([
    ['com.a', 'com.a.0.1a2b3c4d'],
    ['Work', 'Pause', ['com.a.10']],
    ['Private space', 'Lock', ['com.a.12']],
  ]);
});

it('keeps the header of a paused or locked profile, and offers the way back', () => {
  expect(shape(['com.a', 'com.a.10'], [{ ...work, paused: true }, { ...space, paused: true }])).toEqual([['com.a'], ['Work', 'Resume', ['com.a.10']], ['Private space', 'Unlock', []]]);
});

it('shows no header without a profile, none for clones without apps, and never loses an app of an unnamed profile', () => {
  expect(shape(['com.a'], [])).toEqual([['com.a']]);
  expect(shape(['com.a'], [{ id: 11, kind: 'clone', paused: false }])).toEqual([['com.a']]);
  expect(shape(['com.a', 'com.a.11'], [{ id: 11, kind: 'clone', paused: false }])).toEqual([['com.a'], ['Cloned apps', null, ['com.a.11']]]);
  expect(shape(['com.a', 'com.a.14'], [])).toEqual([['com.a'], ['Other profile', null, ['com.a.14']]]);
});
