import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

// The normal suite with the system clock moved to FAKE_NOW:
//   FAKE_NOW=2026-12-17T18:20:00Z npm run test:clock
export default mergeConfig(
  base,
  defineConfig({ test: { setupFiles: ['tests/clockShift.js', 'tests/setupEnv.js'] } }),
);
