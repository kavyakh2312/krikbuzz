// Bundles the server into dist/. Loading thousands of small dependency files is
// most of a cold start, and after a crash the cold start is the outage.
import { rmSync } from 'node:fs';
import { rolldown } from 'rolldown';

rmSync(new URL('dist', import.meta.url), { recursive: true, force: true });
const bundle = await rolldown({
  input: { server: 'src/server.js', hashing: 'src/modules/auth/hashing.js' }, // the second runs on its own threads
  platform: 'node',
  external: [/^mongodb-memory-server/], // local development only
  onLog(level, log, handler) { if (log.code !== 'EVAL') handler(level, log); }, // from a dependency
});
await bundle.write({ dir: 'dist', format: 'esm', entryFileNames: '[name].js' });
