import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../src/launcher', () => ({
  loadApps: jest.fn(async () => [
    {
      kind: 'android',
      key: 'com.example.camera',
      label: 'Camera',
      packageName: 'com.example.camera',
      icon: '',
    },
    {
      kind: 'android',
      key: 'com.example.maps',
      label: 'Maps',
      packageName: 'com.example.maps',
      icon: '',
    },
  ]),
  isDefaultHome: jest.fn(async () => false),
  launchApp: jest.fn(),
  openHomeSettings: jest.fn(async () => true),
  requestDefaultHome: jest.fn(async () => true),
  watchAppChanges: jest.fn(() => () => {}),
}));

jest.mock('../src/favoritesStore', () => ({
  loadFavorites: jest.fn(async () => ['com.example.maps']),
  saveFavorites: jest.fn(async () => {}),
}));

test('shows apps, favorites and both Home controls', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const texts = renderer.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .flat()
    .filter((child): child is string => typeof child === 'string');

  expect(texts).toEqual(expect.arrayContaining(['Camera', 'Maps']));
  expect(texts).toContain('Make Quiet Launcher my Home');
  expect(texts).toContain('Home app settings');
  expect(
    renderer.root.findByProps({
      accessibilityLabel: 'Remove Maps from favorites',
    }),
  ).toBeTruthy();
  await ReactTestRenderer.act(async () => renderer.unmount());
});
