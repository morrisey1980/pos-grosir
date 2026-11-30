import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Semua test API memakai satu file SQLite yang sama → jalankan file berurutan
    // agar cleanup beforeEach tidak saling mengganggu antar file.
    fileParallelism: false,
    // DB test dibuat & di-seed sekali sebelum seluruh suite berjalan
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
