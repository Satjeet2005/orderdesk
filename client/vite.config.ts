import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    // Same-origin API in dev: the browser talks to :5173 only, so the httpOnly refresh cookie works.
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
      // The live-update socket, same origin in dev (in production set VITE_SOCKET_URL).
      '/socket.io': { target: 'http://localhost:4000', changeOrigin: true, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    css: false,
  },
});
