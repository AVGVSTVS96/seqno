import { spawnSync } from "node:child_process"

const all = ["test", "site", "bench", "scroll", "sim", "e2e", "desktop"] as const

type Job = (typeof all)[number]

const forPath = (path: string): readonly Job[] => {
  if (
    /^(?:docs\/|[^/]+\.md$|LICENSE$)/u.test(path) ||
    /^(?:apps|features|packages|tools)\/[^/]+\/README\.md$/u.test(path)
  ) {
    return []
  }

  if (/^(?:(?:apps|features|packages)\/[^/]+|apps\/web\/src\/worker)\/test\//u.test(path)) {
    return ["test"]
  }

  if (path.startsWith("apps/site/")) {
    return path.endsWith(".test.ts") || path.endsWith(".test.tsx") ? ["test", "site"] : ["site"]
  }

  if (path.startsWith("apps/desktop/")) {
    return ["test", "desktop"]
  }

  if (path.startsWith("apps/web/") || path.startsWith("features/")) {
    return ["test", "scroll", "e2e", "desktop"]
  }

  if (path.startsWith("tools/e2e/")) {
    return ["test", "e2e"]
  }

  if (path.startsWith("tools/bench/")) {
    return ["test", "bench", "scroll"]
  }

  if (path.startsWith("tools/sync-sim/")) {
    return ["test", "sim"]
  }

  if (path.startsWith("tools/lint/")) {
    return ["test"]
  }

  return all
}

export const jobsFor = (paths: readonly string[]) =>
  paths.length === 0 ? all : [...new Set(paths.flatMap(forPath))]

if (import.meta.main) {
  const base = process.argv[2] ?? ""

  const diff = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"], {
    encoding: "utf-8",
  })

  const paths = diff.status === 0 ? diff.stdout.split("\0").filter(Boolean) : []

  process.stdout.write(JSON.stringify(jobsFor(paths)))
}
