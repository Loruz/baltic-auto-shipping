import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch {
  // CI provides the variables directly.
}

export default defineConfig({
  // The database tests create and drop their own scratch database.
  test: { testTimeout: 30_000, hookTimeout: 60_000 },
});
