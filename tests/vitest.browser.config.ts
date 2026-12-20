import { defineConfig } from "vitest/config";

if (process.env.CI !== "true")
  throw new Error(
    "real browser journey requires explicit CI invocation after pinned browser installation",
  );

export default defineConfig({
  root: `${import.meta.dirname}/..`,
  test: {
    testTimeout: 60_000,
    hookTimeout: 30_000,
    expect: { poll: { timeout: 30_000 } },
    // Installs the published toolchain once per run (tests/toolchain.setup.mjs).
    globalSetup: [`${import.meta.dirname}/toolchain.setup.mjs`],
    setupFiles: [`${import.meta.dirname}/test-file-limit.mjs`],
    environment: "node",
    include: ["tests/e2e/**/*.journey.browser.test.mjs"],
    // Journeys run one at a time, so none shares the host's world with another.
    fileParallelism: false,
  },
});
