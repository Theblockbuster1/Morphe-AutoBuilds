import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/proxy/github-api': {
        target: 'https://api.github.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/github-api/, ''),
      },
      '/proxy/github-login': {
        target: 'https://github.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/github-login/, ''),
      },
      '/proxy/raw': {
        target: 'https://raw.githubusercontent.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/raw/, ''),
      },
      '/proxy/gitlab': {
        target: 'https://gitlab.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/gitlab/, ''),
      },
      '/proxy/morphe': {
        target: 'https://morphe-patches.software',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy\/morphe/, ''),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
