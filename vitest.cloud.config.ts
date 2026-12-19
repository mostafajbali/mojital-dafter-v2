import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/cloud/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 45_000,
  },
});
