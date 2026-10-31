import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**", "tests/live-*.test.ts"],
    env: {
      GARMIN_PERSONAL_API_KEY: "test_dummy_garmin_api_key",
      GARMIN_TOKEN_CACHE_PATH: path.join(os.tmpdir(), "garmin-unit-test-token-cache.json"),
    },
  },
});
