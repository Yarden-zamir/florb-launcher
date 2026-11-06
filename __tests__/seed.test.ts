import { findApp } from '../src/seed';

const apps = [
  { label: 'Google Maps', packageName: 'maps', icon: '' },
  { label: 'Maps Lite', packageName: 'lite', icon: '' },
  { label: 'Docs', packageName: 'docs', icon: '' },
];

test('matches every name exactly first, then by prefix, and never twice', () => {
  expect(findApp(apps, ['Maps', 'Google Maps'], new Set())?.packageName).toBe('maps');
  expect(findApp(apps, ['Maps'], new Set())?.packageName).toBe('lite');
  expect(findApp(apps, ['Google Maps'], new Set())?.packageName).toBe('maps');
  expect(findApp(apps, ['Docs'], new Set(['docs']))).toBeUndefined();
});
