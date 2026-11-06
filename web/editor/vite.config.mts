import { defineConfig } from 'vite';

/**
 * The layout editor. The sync server serves `dist/` as its assets folder (kitshn.config.ts), so the files sit under
 * `dist/editor/` and load from https://florb-sync.yarden-zamir.com/editor/.
 */
export default defineConfig({
  root: import.meta.dirname,
  base: '/editor/',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir: 'dist/editor',
    emptyOutDir: true,
    target: 'es2022',
  },
});
