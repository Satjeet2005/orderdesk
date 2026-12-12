import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    setupFiles: ['tests/setupEnv.js'],
    // One shared mongod for all workers (started once), so the binary is downloaded once.
    globalSetup: ['tests/globalSetup.js'],
    // mongodb-memory-server startup can be slow on first run
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
