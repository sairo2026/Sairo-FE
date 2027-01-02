import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./src/shared/testing/setup.ts"],
    environmentOptions: { jsdom: { url: "http://localhost/" } },
    testTimeout: 20000,
    // 배포 기본값은 꺼짐이다. 켠 화면을 계속 시험하고, 꺼진 화면은 각 시험이 "false"로 바꿔 확인한다.
    env: {
      NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED: "true",
      NEXT_PUBLIC_INQUIRY_PARTS_ENABLED: "true",
    },
    exclude: ["**/node_modules/**", "e2e/**", "e2e-real/**", ".next/**"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
