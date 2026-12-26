import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  base: './',
  define: { __VERSION__: JSON.stringify(pkg.version) },
  plugins: [preact()],
  test: { testTimeout: 30000, include: ['tests/**/*.test.ts'] },
});
