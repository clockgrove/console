import { defineConfig } from "vitest/config";

if (process.env.CI !== "true")
  throw new Error(
    "real browser journey requires explicit CI invocation after pinned browser installation",
  );

export default defineConfig({
  // The engine's harness runs each journey's world in a child Vitest from the engine checkout.
  root: `${import.meta.dirname}/..`,
  test: {
    testTimeout: 60_000,
    hookTimeout: 30_000,
    expect: { poll: { timeout: 30_000 } },
    setupFiles: [`${import.meta.dirname}/test-file-limit.mjs`],
    environment: "node",
    include: ["tests/e2e/**/*.journey.browser.test.mjs"],
    // Journeys run one at a time, so none shares the host's world with another.
    fileParallelism: false,
  },
});
