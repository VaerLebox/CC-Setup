import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

// Ausgabe in `dist` = `frontendDist` ("../dist") in src-tauri/tauri.conf.json.
export default defineConfig({
  root: path.join(here, 'src/ui'),
  plugins: [react()],
  build: {
    outDir: path.join(here, 'dist'),
    emptyOutDir: true,
    // Kein Inline-Script/-Style (CSP: script-src 'self'; style-src 'self').
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
  },
});
