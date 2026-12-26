import { describe, expect, it } from "vitest"
import { jobsFor } from "./ci-jobs.ts"

describe("CI jobs", () => {
  it("keeps site builds and documentation edits off the graph and browser runners", () => {
    expect(jobsFor(["docs/roadmap.md", "README.md", "packages/vault/README.md"])).toEqual([])
    expect(
      jobsFor(["apps/desktop/README.md", "tools/bench/README.md", "features/pdf/README.md"]),
    ).toEqual([])
    expect(jobsFor(["apps/site/src/App.tsx", "docs/screenshots/hero.png"])).toEqual(["site"])
  })

  it("runs browser flows and scroll benchmarks for the app and its features", () => {
    expect(jobsFor(["features/editor/src/editor.ts", "apps/web/src/worker/session.ts"])).toEqual([
      "test",
      "scroll",
      "e2e",
      "desktop",
    ])
  })

  it("runs the Node matrix alone for Vitest suites and their helpers", () => {
    expect(
      jobsFor([
        "apps/web/src/worker/test/clock.ts",
        "features/editor/test/mount.ts",
        "packages/git/test/browser/scenarios.ts",
        "packages/vault/test/device.test.ts",
      ]),
    ).toEqual(["test"])
    expect(jobsFor(["apps/web/test/a.test.ts", "tools/e2e/flows/edit.e2e.ts"])).toEqual([
      "test",
      "e2e",
    ])
  })

  it("keeps both sides of a move and runs each job once", () => {
    expect(jobsFor(["tools/e2e/src/graph.ts", "tools/bench/src/graph.ts"])).toEqual([
      "test",
      "e2e",
      "bench",
      "scroll",
    ])
    expect(jobsFor(["tools/sync-sim/src/sim.ts", "apps/desktop/src/main.ts"])).toEqual([
      "test",
      "sim",
      "desktop",
    ])
  })

  it("runs everything for shared code, unknown paths and unavailable diffs", () => {
    const all = ["test", "site", "bench", "scroll", "sim", "e2e", "desktop"]
    expect(jobsFor(["packages/graph/src/history.ts"])).toEqual(all)
    expect(jobsFor(["docs/roadmap.md", "pnpm-lock.yaml"])).toEqual(all)
    expect(jobsFor(["fixtures/graphs/showcase/pages/Reading List.md"])).toEqual(all)
    expect(jobsFor(["fixtures/graphs/showcase/pages/README.md"])).toEqual(all)
    expect(jobsFor(["new-workspace/src/view.ts"])).toEqual(all)
    expect(jobsFor([])).toEqual(all)
  })
})
