const preset = require('@react-native/jest-preset');

module.exports = {
  preset: '@react-native/jest-preset',
  // bin/*.mjs are plain Node modules; the tests import them too.
  moduleFileExtensions: ['ts', 'tsx', 'js', 'mjs', 'json'],
  transform: { ...preset.transform, '^.+\\.mjs$': 'babel-jest' },
};
