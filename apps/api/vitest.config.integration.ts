import { defineConfig } from 'vitest/config';
import { loadRootEnvironment } from './src/common/config/load-root-environment.js';
import { assertTestDatabaseUrl } from './test/database-target.js';

loadRootEnvironment();

const testUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    include: ['test/**/*.integration-spec.ts'],
    globalSetup: ['./test/database.setup.ts'],
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 10_000,
    env: { DATABASE_URL: testUrl },
  },
});
