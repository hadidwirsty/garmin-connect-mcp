import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
    env: {
      GARMIN_PERSONAL_API_KEY: "test_dummy_garmin_api_key",
    },
  },
});
