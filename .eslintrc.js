module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: ['android/**/build/**', 'web/launcher/dist/**', 'web/editor/dist/**'],
  overrides: [
    {
      // The launcher web pages, the layout editor (Preact) and the scripts of website panes run in a browser, not React Native.
      files: ['android/app/src/main/assets/pane/*.js', 'web/launcher/**/*.ts', 'web/launcher/**/*.tsx', 'web/editor/**/*.ts', 'web/editor/**/*.tsx'],
      env: { browser: true },
      rules: { 'react-native/no-inline-styles': 'off', 'react/no-unknown-property': 'off' },
    },
  ],
};
