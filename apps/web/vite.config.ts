import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';

const api = process.env.ATLAS_API_URL ?? 'http://127.0.0.1:8000';
const port = Number(process.env.ATLAS_WEB_PORT ?? 5173);

/** The dev server and `vite preview` both reach the API this way. */
const proxy: Record<string, ProxyOptions> = {
  '/api': {
    target: api,
    changeOrigin: false,
    configure(proxy) {
      // Answer in the contract's error shape so the UI can say what is wrong.
      proxy.on('error', (_err, _req, res) => {
        if (!('writeHead' in res)) return;
        if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'unavailable', message: `No answer from the ATLAS API at ${api}.` } }));
      });
    },
  },
};

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    proxy,
  },
  preview: { host: '127.0.0.1', port, strictPort: true, proxy },
  build: { sourcemap: false, target: 'es2023' },
  test: { environment: 'jsdom', setupFiles: ['src/test/setup.ts'], css: false, restoreMocks: true, testTimeout: 15000 },
});
