const preset = require('@react-native/jest-preset');

module.exports = {
  // The settings screens take seconds to draw on a busy machine, and one timeout breaks the tests after it.
  testTimeout: 30_000,
  preset: '@react-native/jest-preset',
  // bin/*.mjs are plain Node modules; the tests import them too.
  moduleFileExtensions: ['ts', 'tsx', 'js', 'mjs', 'json'],
  transform: { ...preset.transform, '^.+\\.mjs$': 'babel-jest' },
};
