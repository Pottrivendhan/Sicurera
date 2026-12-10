import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      USE_PGLITE: 'true',
      PGLITE_MEMORY: 'true',
      LOCAL_STORAGE_DIR: './data/test-storage',
    },
  },
});
