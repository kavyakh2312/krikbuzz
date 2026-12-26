import { defineConfig } from 'vitest/config';

// These measure real time. All tests share one database server, and each app that starts
// elsewhere creates its databases there, which holds up every other save. So they wait
// until the rest are done, then run one at a time.
const TIMED = ['realtime', 'delivery', 'recovery', 'live'].map((name) => `tests/integration/${name}.test.js`);
const shared = { pool: 'forks', testTimeout: 20_000, hookTimeout: 60_000 };

export default defineConfig({
  test: {
    globalSetup: './tests/globalSetup.js',
    projects: [
      { test: { ...shared, name: 'main', include: ['tests/**/*.test.js'], exclude: TIMED, maxWorkers: 4, sequence: { groupOrder: 0 } } },
      { test: { ...shared, name: 'timed', include: TIMED, maxWorkers: 1, sequence: { groupOrder: 1 } } },
    ],
  },
});
