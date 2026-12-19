import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Allow sufficient time for 100-seed property sweeps on slower CI runners.
    testTimeout: 20000,
  },
});
