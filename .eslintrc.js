module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: ['android/**/build/**', 'web/launcher/dist/**', 'web/editor/dist/**'],
  overrides: [
    {
      // The launcher web pages and the layout editor run in a browser, with Preact, not React Native.
      files: ['web/launcher/**/*.ts', 'web/launcher/**/*.tsx', 'web/editor/**/*.ts', 'web/editor/**/*.tsx'],
      env: { browser: true },
      rules: { 'react-native/no-inline-styles': 'off', 'react/no-unknown-property': 'off' },
    },
  ],
};
