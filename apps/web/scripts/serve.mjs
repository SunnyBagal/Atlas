// Builds the app with fixtures and serves it on a free port. It never touches dist/.
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { build, preview } from 'vite';

export async function serveFixtures(name) {
  process.env.VITE_FIXTURES = '1';
  // One folder for each run. Two runs in one folder take each other's files away, and a page that loads late then fails.
  const outDir = path.resolve('node_modules/.cache', `${name}-${process.pid}`);
  await build({ logLevel: 'warn', build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 5000 } });
  const server = await preview({ logLevel: 'warn', build: { outDir }, preview: { port: 5190, strictPort: false } });
  return { base: server.resolvedUrls.local[0].replace(/\/$/, ''), close: async () => { await server.close(); await rm(outDir, { recursive: true, force: true }); } };
}
