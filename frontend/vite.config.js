import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const API = process.env.ESIGN_API_URL || 'http://localhost:3060'

// pdf.js needs its character maps, standard fonts and wasm decoders at runtime.
// Served from node_modules in dev and copied into dist/pdfjs at build time.
const PDFJS_ASSETS = ['cmaps', 'standard_fonts', 'wasm']
const pdfjsRoot = path.resolve('node_modules/pdfjs-dist')

function pdfjsAssets() {
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = path.join(pdfjsRoot, decodeURIComponent(req.url.split('?')[0]))
        if (!file.startsWith(pdfjsRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next()
        fs.createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      for (const dir of PDFJS_ASSETS) {
        const src = path.join(pdfjsRoot, dir)
        if (fs.existsSync(src)) fs.cpSync(src, path.resolve('dist/pdfjs', dir), { recursive: true })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  server: {
    port: 5160,
    strictPort: true,
    proxy: {
      '/api': { target: API, changeOrigin: false },
      '^/v(/|$)': { target: API, changeOrigin: false },
    },
  },
  build: { chunkSizeWarningLimit: 1500 },
})
