import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['features/**/__tests__/**/*.test.ts', 'config/**/*.test.ts'],
    environment: 'node',
  },
});
