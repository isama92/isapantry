import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // The dev server is meant to run in the Compose stack, which maps the port to the slot of
  // the checkout and sets BACKEND_ORIGIN. There is no fallback, because any fixed host port
  // could belong to another checkout.
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: process.env.BACKEND_ORIGIN, changeOrigin: true },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
