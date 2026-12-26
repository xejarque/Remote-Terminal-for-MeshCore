import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

// React Testing Library's `act()` requires React to be loaded in development
// mode. Without this, testing-library throws "act(...) is not supported in
// production builds of React". Setting NODE_ENV=test before the test runner
// picks up the config ensures React renders in the right mode.
process.env.NODE_ENV = 'test';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
