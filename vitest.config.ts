import { configDefaults, defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/pnpm-lock.yaml",
      "**/pnpm-workspace.yaml",
      "**/oxlint.config.ts",
      "**/fixtures/graphs/**",
    ],
    projects: [
      "packages/*",
      "apps/*",
      "features/*",
      "tools/*",
      "fixtures",
      { root: "scripts", test: { name: "scripts" } },
      {
        root: "packages/graph",
        test: {
          name: "@seqno/graph v2",
          include: ["test/**/*.test.ts"],
          exclude: ["test/loader.test.ts"],
          env: { SEQNO_GRAPH: "v2" },
        },
      },
      {
        root: "apps/web",
        test: {
          name: "@seqno/web v2",
          environment: "node",
          include: ["src/worker/test/core.test.ts"],
          env: { SEQNO_GRAPH: "v2" },
        },
      },
    ],
  },
})
