import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/lan-server/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
    // 避免 Windows 多 worker 并发改写同一转换缓存导致 EPERM。
    maxWorkers: 1,
    minWorkers: 1
  }
});
