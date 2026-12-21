import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./src/shared/testing/setup.ts"],
    environmentOptions: { jsdom: { url: "http://localhost/" } },
    testTimeout: 20000,
    exclude: ["**/node_modules/**", "e2e/**", "e2e-real/**", ".next/**"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
