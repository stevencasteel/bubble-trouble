/** Vitest config: sim specs run in plain Node (the sim has no DOM). */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'src/app/**/*.test.ts'],
    environment: 'node',
  },
});
