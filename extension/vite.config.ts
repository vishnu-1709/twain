import { defineConfig, loadEnv } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { buildManifest } from './manifest.config';

// .env.local lives at the repo root. An empty .env.local is valid: Firebase stays stubbed.
const envDir = resolve(__dirname, '..');

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, '');
  const mock = mode === 'mock' || env.TWAIN_MOCK === '1' || process.env.TWAIN_MOCK === '1';
  return {
    envDir,
    plugins: [preact(), crx({ manifest: buildManifest(env.VITE_DEMO_SITE_ORIGIN ?? '') })],
    define: {
      __TWAIN_MOCK__: JSON.stringify(mock),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'chrome139',
      // The states gallery is for design review; it is not shipped in production builds.
      ...(mode === 'production' ? {} : { rollupOptions: { input: { gallery: resolve(__dirname, 'src/sidepanel/gallery.html'), harness: resolve(__dirname, 'src/sidepanel/harness.html') } } }),
    },
    server: { port: 5174, strictPort: true, hmr: { port: 5174 } },
  };
});
