import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'
import path from 'path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backend = env.VITE_BACKEND_URL || 'http://127.0.0.1:8000'
  return {
    base: mode === 'production' ? '/static/' : '/',
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/panel': { target: backend, changeOrigin: true },
        '/media': { target: backend, changeOrigin: true },
      },
    },
    // Build output goes into the backend staticfiles so Django can serve them.
    // Bug #1 fix: the backend Django app serves index.html for all unknown routes.
    build: {
      outDir: path.resolve(__dirname, '../staticfiles_frontend'),
      emptyOutDir: true,
    },
  }
})
