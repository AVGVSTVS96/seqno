import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  applyEdits,
  configFile,
  generateEdits,
  generateGraph,
  graphDigest,
  graphStats,
  logseqConfig,
  logseqPageFiles,
  readGraph,
  toLogseqFiles,
  type GeneratedGraph,
} from "../src/index.ts"

const graph = generateGraph()

describe("generateGraph", () => {
  it("is deterministic per seed", () => {
    expect(graphDigest(generateGraph())).toBe(graphDigest(graph))
    expect(graphDigest(generateGraph({ seed: 2 }))).not.toBe(graphDigest(graph))
  })

  it("matches the phase 0 fixture digest, so spike numbers stay comparable", () => {
    expect(graphDigest(graph)).toBe("5405c909c0dd19e2")
  })

  it("has the requested shape", () => {
    const stats = graphStats(graph)
    expect(stats).toMatchObject({ pages: 1_500, journals: 365, blocks: 50_000 })
    expect(stats.textLength.min).toBeGreaterThanOrEqual(10)
    expect(stats.textLength.max).toBeLessThanOrEqual(300)
    expect(Math.max(...Object.keys(stats.depth).map(Number))).toBe(10)
    const shallow = [1, 2, 3, 4].reduce((sum, d) => sum + stats.depth[d]!, 0)
    expect(shallow / stats.blocks).toBeGreaterThan(0.9)
    expect(Math.min(stats.pageRefs, stats.tags, stats.blockRefs, stats.tasks, stats.properties)).toBeGreaterThan(1_000)
  })

  it("lists parents before children and only references things that exist", () => {
    const pageNames = new Set(graph.pages.map((page) => page.name))
    const seen = new Set<string>()
    const missing = new Set<string>()

    for (const block of graph.blocks) {
      if (block.parentId !== null && !seen.has(block.parentId)) {
        missing.add(`parent ${block.parentId} before ${block.id}`)
      }

      seen.add(block.id)
      for (const [, name = ""] of block.text.matchAll(/\[\[([^\]]+)\]\]/gu)) {
        if (!pageNames.has(name)) missing.add(`page ${name}`)
      }
    }

    for (const block of graph.blocks) {
      for (const [, id = ""] of block.text.matchAll(/\(\(([0-9a-f-]{36})\)\)/gu)) {
        if (!seen.has(id)) missing.add(`block ${id}`)
      }
    }

    expect([...missing]).toEqual([])
    expect(/[^\x00-\x7f]/.test(graph.blocks.map((b) => b.text).join(""))).toBe(false)
  })
})

describe("generateEdits", () => {
  const first = generateEdits(graph, { seed: 1, count: 10_000 })

  it("is deterministic and covers every edit tag", () => {
    expect(generateEdits(graph, { seed: 1, count: 10_000 })).toEqual(first)
    expect(new Set(first.map((e) => e._tag))).toEqual(new Set(["InsertText", "DeleteText", "CreateBlock", "MoveBlock", "DeleteBlock"]))
  })

  it("only produces edits that are valid against the evolving state", () => {
    const after = applyEdits(graph, first)
    const ids = new Set(after.blocks.map((b) => b.id))
    expect(ids.size).toBe(after.blocks.length)
    const second = generateEdits(graph, { seed: 2, count: 2_000, prior: first })
    expect(() => applyEdits(graph, [...first, ...second])).not.toThrow()
  })

  it("matches the phase 0 digest after 10k edits", () => {
    expect(graphDigest(applyEdits(graph, first))).toBe("a9197d2c91dfba7c")
  })
})

describe("toLogseqFiles", () => {
  it("writes pages, journals, nesting, multi-line text and id:: for referenced blocks", () => {
    const target = "00000000-0000-4000-8000-000000000002"
    const small: GeneratedGraph = {
      options: { seed: 1, blocks: 4, pages: 1, journals: 1, firstJournalDay: 20250102 },
      pages: [
        { id: "p1", name: "project/Alpha", journalDay: null },
        { id: "p2", name: "Jan 2nd, 2025", journalDay: 20250102 },
      ],
      blocks: [
        { id: "b1", pageId: "p1", parentId: null, text: "type:: project\nstatus:: active" },
        { id: target, pageId: "p1", parentId: null, text: "TODO ship it\nSCHEDULED: <2025-01-03 Fri>\nsecond line" },
        { id: "b3", pageId: "p1", parentId: target, text: "child" },
        { id: "b4", pageId: "p2", parentId: null, text: `see ((${target}))` },
      ],
    }
    expect(toLogseqFiles(small)).toEqual([
      { path: "logseq/config.edn", content: logseqConfig },
      {
        path: "pages/project___Alpha.md",
        content: `- type:: project\n  status:: active\n- TODO ship it\n  SCHEDULED: <2025-01-03 Fri>\n  id:: ${target}\n  second line\n\t- child\n`,
      },
      { path: "journals/2025_01_02.md", content: `- see ((${target}))\n` },
    ])
  })

  it("writes the same files page by page, one generated page at a time", () => {
    const options = { seed: 7, blocks: 3_000, pages: 60, journals: 40 }
    const files = toLogseqFiles(generateGraph(options))
    expect([configFile, ...logseqPageFiles(options)]).toEqual(files)
    expect(files.some((f) => f.content.includes("id:: "))).toBe(true)
  })

  it("gives every page of the 50k graph its own file", () => {
    const files = toLogseqFiles(graph)
    expect(files.length).toBe(1 + 1_500 + 365)
    expect(new Set(files.map((f) => f.path)).size).toBe(files.length)
    expect(files.find((f) => f.path === "journals/2025_12_31.md")?.content.startsWith("- ")).toBe(true)
  })
})

describe("cli generate", () => {
  it("writes the same Logseq folder that toLogseqFiles returns", async () => {
    const options = { seed: 7, blocks: 300, pages: 20, journals: 5 }
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
    const written = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
          const out = yield* fs.makeTempDirectoryScoped({ prefix: "seqno-fixtures-" })
          const args = ["generate", "--seed", "7", "--blocks", "300", "--pages", "20", "--journals", "5", "--out", out]
          const printed = yield* spawner.string(ChildProcess.make("node", [cli, ...args]))
          return { printed: JSON.parse(printed), files: yield* readGraph(out) }
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
    )
    const expected = toLogseqFiles(generateGraph(options))
    expect(written.printed.files).toBe(26)
    expect(written.printed.digest).toBe(graphDigest(generateGraph(options)))
    expect(written.files).toEqual([...expected].sort((a, b) => (a.path < b.path ? -1 : 1)))
  })
})
