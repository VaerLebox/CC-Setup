import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

// Bewusst ohne `server.host`/`preview.host`: Der Vite-Entwicklungsserver bleibt auf dem
// Standard (localhost). Ausgeliefert wird der Build vom Dashboard-Server (#10), Ordner
// `ui/dist` entspricht STATIC_DIR in src/server/app.ts.
export default defineConfig({
  root: path.join(here, 'src/ui'),
  plugins: [react()],
  build: {
    outDir: path.join(here, 'ui/dist'),
    emptyOutDir: true,
    // Kein Inline-Script/-Style (CSP: script-src 'self'; style-src 'self').
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
  },
});
