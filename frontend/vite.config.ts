import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const rootDir = dirname(fileURLToPath(import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8000',
      '/ws': { target: 'ws://localhost:8000', ws: true },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        // Built as its own entry so it lands at a stable /sw.js (no hash)
        // at the site root — a service worker's scope is the directory
        // it's served from, and registration needs a fixed, predictable URL.
        sw: resolve(rootDir, 'src/sw.ts'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/react-dom/')) return 'react-dom'
          if (id.includes('/node_modules/i18next/')) return 'i18next'
        },
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
})
