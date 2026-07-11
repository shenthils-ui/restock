import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Copies index.html to 404.html so GitHub Pages serves the SPA for deep links
// on a first visit (before any service worker exists).
function spaFallback404(outDir) {
  return {
    name: 'spa-fallback-404',
    closeBundle() {
      const index = path.join(__dirname, outDir, 'index.html');
      if (fs.existsSync(index)) {
        fs.copyFileSync(index, path.join(__dirname, outDir, '404.html'));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  // The Pages workflow derives this from the repo name (e.g. "/restock/").
  const base = process.env.VITE_BASE || '/';
  const outDir = standalone ? 'dist-standalone' : 'dist';

  return {
    base,
    build: { outDir },
    resolve: {
      alias: {
        // Build-time decision: standalone talks to the in-browser sql.js
        // engine, the server build talks to fetch(). The server build never
        // references local.js, so no wasm ends up in its output.
        '#engine': path.resolve(__dirname, standalone ? 'src/engine/local.js' : 'src/engine/remote.js'),
      },
    },
    define: {
      'import.meta.env.VITE_STANDALONE': JSON.stringify(standalone),
    },
    plugins: [
      react(),
      tailwindcss(),
      standalone && VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'],
        manifest: {
          name: 'Restock',
          short_name: 'Restock',
          description: 'Household grocery list with two-phone sync via share bundles.',
          start_url: base,
          scope: base,
          display: 'standalone',
          background_color: '#f8fafc',
          theme_color: '#16a34a',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          // Android share sheet -> Restock routes shared text to the Import
          // screen. Must follow the same base path as everything else.
          share_target: {
            action: `${base}import`,
            method: 'GET',
            params: { text: 'text', title: 'title', url: 'url' },
          },
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,wasm,png,svg,webmanifest}'],
          // sql.js wasm is ~1.5 MB; make sure it is precached for offline.
          maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
          navigateFallback: `${base}index.html`,
          navigateFallbackDenylist: [/\/api\//],
        },
      }),
      standalone && spaFallback404(outDir),
    ].filter(Boolean),
    server: {
      proxy: standalone ? undefined : { '/api': 'http://localhost:8787' },
    },
  };
});
