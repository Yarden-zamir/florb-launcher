import { defineConfig } from 'vite';

/**
 * The bundled launcher pages. Florb serves `dist/` at https://appassets.androidplatform.net/launcher/
 * (WebViewAssetLoader in SitePageView.kt); android/app/build.gradle builds and copies it into the APK assets.
 */
export default defineConfig({
  root: __dirname,
  base: '/launcher/',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome110',
    // One small file per page; no source maps in the APK.
    sourcemap: false,
    rollupOptions: { input: { grid: `${__dirname}/grid.html`, drawer: `${__dirname}/drawer.html` } },
  },
});
