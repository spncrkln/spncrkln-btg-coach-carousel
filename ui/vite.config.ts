import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Builds straight into ../public, which is the folder Netlify serves. Nothing else in there is touched.
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: {
    outDir: '../public',
    emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: 'assets/app.js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/app[extname]' } },
  },
  server: { proxy: { '/api': 'http://localhost:8888' } },
})
