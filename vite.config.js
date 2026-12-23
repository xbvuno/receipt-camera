import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import wasm from 'vite-plugin-wasm';
import workboxBuild from 'workbox-build';

function generateServiceWorker() {
  let resolvedBase = '/';
  return {
    name: 'generate-sw',
    configResolved(config) {
      resolvedBase = config.base || '/';
    },
    closeBundle: async (error) => {
      if (error) return;
      await workboxBuild.generateSW({
        globDirectory: 'dist',
        globPatterns: [
          '**/*.{js,css,html,png,svg,jpg,jpeg,webp,gif,ico,json,wasm,woff2,mp3}',
        ],
        globIgnores: ['og-banner.png', 'robots.txt', 'sitemap.xml', '404.html'],
        swDest: 'dist/sw.js',
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: `${resolvedBase}index.html`,
        runtimeCaching: [
          {
            urlPattern: ({ request }) =>
              request.destination === 'document' ||
              request.destination === 'script' ||
              request.destination === 'style',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'static-resources',
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'image-cache',
              expiration: { maxEntries: 100, maxAgeSeconds: 2592000 },
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'font',
            handler: 'CacheFirst',
            options: {
              cacheName: 'font-cache',
              expiration: { maxEntries: 20, maxAgeSeconds: 31536000 },
            },
          },
        ],
      });
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [
    svelte(),
    wasm(),
    generateServiceWorker(),
  ],
  build: {
    target: 'esnext',
  },
  worker: {
    format: 'es',
    plugins: () => [wasm()],
  },
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
  },
  preview: {
    port: 4173,
    host: true,
    allowedHosts: true,
  },
});
