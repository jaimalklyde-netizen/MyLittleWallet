import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Version de l'interface web, indépendante de celle de l'application Android : date du build et commit.
function webVersion(): string {
  const day = new Date().toISOString().slice(0, 10);
  try {
    return `${day}-${execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()}`;
  } catch {
    return day;
  }
}

// base './' : fonctionne à la racine d'un domaine comme sous /<depot>/ sur GitHub Pages.
export default defineConfig({
  base: './',
  define: { __WEB_VERSION__: JSON.stringify(webVersion()) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'MyLittleWallet',
        short_name: 'Wallet',
        description: 'Suivi des dépenses et des entrées, hors ligne, en francs guinéens.',
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F2F2F7',
        theme_color: '#F2F2F7',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        navigateFallback: 'index.html',
        importScripts: ['push-sw.js'],
      },
    }),
  ],
});
