import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option, Queue, Stream } from "effect"
import { BlockId, PageId, normalizePageName } from "@seqno/domain"
import type { GraphEvent, Props } from "@seqno/domain"
import { Index } from "@seqno/index"
import type { LiveQuery, Sqlite } from "@seqno/index"
import { layerNode } from "@seqno/index/node"
import { parseLogseqQuery } from "@seqno/query"
import { layerWasmMemory } from "@seqno/index/wasm"

const pageId = (n: number) => PageId.make(`01920000-0000-7000-8000-1${String(n).padStart(11, "0")}`)

const blockId = (n: number) =>
  BlockId.make(`01920000-0000-7000-8000-2${String(n).padStart(11, "0")}`)

const upsertPage = (
  id: PageId,
  title: string,
  props: Props = {},
  journalDay: number | null = null,
): GraphEvent => ({
  _tag: "PageUpserted",
  page: { id, name: normalizePageName(title), title, journalDay, props },
})

const upsertBlock = (
  id: BlockId,
  page: PageId,
  text: string,
  options: {
    readonly parentId?: BlockId
    readonly props?: Props
    readonly updatedAt?: number
  } = {},
): GraphEvent => ({
  _tag: "BlockUpserted",
  block: {
    id,
    pageId: page,
    parentId: options.parentId ?? null,
    text,
    collapsed: false,
    props: options.props ?? {},
  },
  createdAt: 1000,
  updatedAt: options.updatedAt ?? 1000,
})

const pagesOf = (...events: readonly GraphEvent[]) =>
  Effect.succeed(events.flatMap((event) => (event._tag === "PageUpserted" ? [event.page] : [])))

const project = pageId(1)
const journal = pageId(2)
const notes = pageId(3)

const graph: readonly GraphEvent[] = [
  upsertPage(project, "Project", { alias: "proj" }),
  upsertPage(journal, "Oct 6th, 2026", {}, 20_261_006),
  upsertPage(notes, "Notes"),
  upsertBlock(blockId(1), project, "self link [[Project]]"),
  upsertBlock(blockId(2), journal, "worked on [[Project]]"),
  upsertBlock(blockId(3), journal, "child mentions [[project]]", { parentId: blockId(2) }),
  upsertBlock(blockId(4), journal, "#proj standup"),
  upsertBlock(blockId(5), notes, "see [[Project]]"),
  upsertBlock(blockId(6), notes, "tagged by property", { props: { tags: "Project, Other" } }),
  upsertBlock(blockId(7), notes, "Deploy the app on Friday"),
  upsertBlock(blockId(8), notes, "deployment checklist", { parentId: blockId(7) }),
]

const todos: LiveQuery = {
  sql: "SELECT count(*) FROM tasks WHERE status = 'todo'",
  params: [],
  reads: ["task.status"],
}

const ids = (hits: ReadonlyArray<{ readonly blockId: BlockId }>) => hits.map((hit) => hit.blockId)

const usingIndex =
  (sqlite: Layer.Layer<Sqlite, unknown>) =>
  <A, E, R>(body: (index: Index["Service"]) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      return yield* body(yield* Index)
    }).pipe(Effect.provide(Index.layer.pipe(Layer.provide(sqlite))))

const drivers = [
  ["node:sqlite", () => layerNode()],
  ["sqlite-wasm", () => layerWasmMemory],
] as const

describe.each(drivers)("%s", (_driver, sqlite) => {
  it.effect("indexes tasks, refs, props and the tree so plain SQL can read them", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          upsertPage(notes, "Notes"),
          upsertBlock(blockId(1), notes, "TODO [#A] ship #release\nSCHEDULED: <2026-10-07 Wed>", {
            props: { owner: "[[Ana]]", Estimate: "3" },
          }),
          upsertBlock(blockId(2), notes, "notes on `#not-a-tag`", { parentId: blockId(1) }),
        ])
        assert.deepStrictEqual(
          yield* index.query(
            "SELECT b.id, t.status, t.priority, t.scheduled, t.deadline FROM tasks t JOIN blocks b ON b.rid = t.block",
          ),
          [[blockId(1), "todo", "a", 20_261_007, null]],
        )
        assert.deepStrictEqual(yield* index.query("SELECT target, tag FROM refs ORDER BY target"), [
          ["ana", 0],
          ["release", 1],
        ])
        assert.deepStrictEqual(
          yield* index.query("SELECT key, value, num FROM props ORDER BY key"),
          [
            ["estimate", "3", 3],
            ["owner", "ana", null],
          ],
        )
        assert.deepStrictEqual(
          yield* index.query("SELECT c.id, p.id FROM blocks c JOIN blocks p ON p.rid = c.parent"),
          [[blockId(2), blockId(1)]],
        )
      }),
    ),
  )

  it.effect("finds backlinks by name, alias, tag and tag property, newest journal first", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        assert.deepStrictEqual(yield* index.backlinks(project), [
          { blockId: blockId(2), pageId: journal, text: "worked on [[Project]]" },
          { blockId: blockId(3), pageId: journal, text: "child mentions [[project]]" },
          { blockId: blockId(4), pageId: journal, text: "#proj standup" },
          { blockId: blockId(5), pageId: notes, text: "see [[Project]]" },
          { blockId: blockId(6), pageId: notes, text: "tagged by property" },
        ])
      }),
    ),
  )

  it.effect("keeps backlinks current through edits, subtree deletes and renames", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        yield* index.apply([
          upsertBlock(blockId(5), notes, "see [[Notes]] instead"),
          { _tag: "BlockDeleted", blockId: blockId(2), pageId: journal },
          upsertPage(project, "Launch"),
          upsertBlock(blockId(9), notes, "ready for [[launch]]"),
        ])
        assert.deepStrictEqual(yield* index.backlinks(project), [
          { blockId: blockId(9), pageId: notes, text: "ready for [[launch]]" },
        ])
        assert.deepStrictEqual(yield* index.query("SELECT count(*) FROM blocks WHERE page = 2"), [
          [1],
        ])
      }),
    ),
  )

  it.effect("finds unlinked mentions of a page's name and aliases, skipping linked ones", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          ...graph,
          upsertBlock(blockId(9), notes, "the project plan needs a review"),
          upsertBlock(blockId(10), journal, "PROJ budget, and [[Project]] linked too"),
          upsertBlock(blockId(11), project, "this project page mentions itself"),
          upsertBlock(blockId(12), notes, "projection is a different word"),
        ])
        assert.deepStrictEqual(yield* index.unlinkedReferences(project), [
          { blockId: blockId(9), pageId: notes, text: "the project plan needs a review" },
        ])
        assert.deepStrictEqual(yield* index.unlinkedReferences(pageId(99)), [])
      }),
    ),
  )

  it.effect("counts backlinks and reads first and last edit times per page", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          ...graph,
          upsertBlock(blockId(9), notes, "edited later", { updatedAt: 5000 }),
        ])
        const stats = yield* index.pageStats
        assert.deepStrictEqual(
          stats.toSorted((left, right) => left.pageId.localeCompare(right.pageId)),
          [
            { pageId: project, backlinks: 5, created: 1000, updated: 1000 },
            { pageId: journal, backlinks: 0, created: 1000, updated: 1000 },
            { pageId: notes, backlinks: 0, created: 1000, updated: 5000 },
          ],
        )
      }),
    ),
  )

  it.effect("keeps each page's backlink count through moves, aliases, renames and deletes", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const launch = pageId(4)

        const titles = new Map([
          [project, "project"],
          [journal, "journal"],
          [notes, "notes"],
          [launch, "launch"],
        ])

        const counts = Effect.map(index.pageStats, (stats) =>
          Object.fromEntries(
            stats.flatMap((stat) =>
              stat.backlinks > 0
                ? [[String(titles.get(stat.pageId)), stat.backlinks] as const]
                : [],
            ),
          ),
        )

        yield* index.apply(graph)
        assert.deepStrictEqual(yield* counts, { project: 5 })
        yield* index.apply([
          { _tag: "BlockMoved", blockId: blockId(2), pageId: project, parentId: null },
        ])
        assert.deepStrictEqual(yield* counts, { project: 3 })
        yield* index.apply([
          { _tag: "BlockMoved", blockId: blockId(2), pageId: notes, parentId: null },
          upsertBlock(blockId(9), notes, "[[Project]], also known as #proj, and [[Launch]]"),
          upsertBlock(blockId(4), journal, "standup"),
        ])
        assert.deepStrictEqual(yield* counts, { project: 5 })
        yield* index.apply([upsertPage(project, "Project"), upsertPage(launch, "Launch")])
        assert.deepStrictEqual(yield* counts, { project: 5, launch: 1 })
        yield* index.apply([
          upsertPage(project, "Launch plan", { alias: "launch" }),
          upsertBlock(blockId(10), journal, "[[launch plan]] and [[Launch]]"),
        ])
        assert.deepStrictEqual(yield* counts, { project: 2, launch: 2 })
        yield* index.apply([
          { _tag: "BlockDeleted", blockId: blockId(2), pageId: notes },
          { _tag: "PageDeleted", pageId: journal },
        ])
        assert.deepStrictEqual(yield* counts, { project: 1, launch: 1 })
      }),
    ),
  )

  it.effect("keeps backlink counts equal to counting them, over random edits", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        let state = 7

        const random = (below: number) => {
          state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0

          return (state >>> 8) % below
        }

        const names = ["alpha", "beta", "gamma", "delta", "omega"]
        const pages = [1, 2, 3, 4].map(pageId)
        const live = new Map<BlockId, PageId>()
        const parents = new Map<BlockId, BlockId | null>()

        const subtree = (id: BlockId): readonly BlockId[] => [
          id,
          ...[...parents].flatMap(([child, parent]) => (parent === id ? subtree(child) : [])),
        ]

        const pick = <A>(from: readonly A[]): A => from[random(from.length)] ?? assert.fail()

        const text = () =>
          Array.from({ length: random(4) }, () => `[[${pick(names)}]]`).join(" and ")

        const renamed = (page: PageId): GraphEvent =>
          upsertPage(page, pick(names), random(2) === 0 ? {} : { alias: pick(names) })

        const step = (): readonly GraphEvent[] => {
          const blocks = [...live.keys()]
          const kind = blocks.length === 0 ? 0 : random(5)

          if (kind === 0) {
            const id = blockId(100 + random(40))
            const page = live.get(id) ?? pick(pages)
            live.set(id, page)
            parents.set(id, null)

            return [upsertBlock(id, page, text())]
          }

          if (kind === 1) {
            const id = pick(blocks)
            const page = pick(pages)
            const moving = subtree(id)

            const under = blocks.filter(
              (other) => !moving.includes(other) && live.get(other) === page,
            )

            const parent = under.length === 0 || random(2) === 0 ? null : pick(under)

            for (const moved of moving) {
              live.set(moved, page)
            }

            parents.set(id, parent)

            return [{ _tag: "BlockMoved", blockId: id, pageId: page, parentId: parent }]
          }

          if (kind === 2) {
            const id = pick(blocks)

            for (const gone of subtree(id)) {
              live.delete(gone)
              parents.delete(gone)
            }

            return [{ _tag: "BlockDeleted", blockId: id, pageId: pageId(0) }]
          }

          return [renamed(pick(pages))]
        }

        const counted = `
SELECT p.id, (SELECT count(DISTINCT r.block) FROM page_names n
  JOIN refs r ON r.target = n.name
  JOIN blocks b ON b.rid = r.block
  WHERE n.page = p.rid AND b.page != p.rid)
FROM pages p ORDER BY p.id`

        yield* index.apply(pages.map(renamed))

        for (let round = 0; round < 300; round++) {
          yield* index.apply(Array.from({ length: 1 + random(4) }, step).flat())

          const stored = (yield* index.pageStats)
            .map((stat) => [stat.pageId, stat.backlinks])
            .toSorted(([left], [right]) => String(left).localeCompare(String(right)))

          assert.deepStrictEqual(stored, yield* index.query(counted))
        }
      }),
    ),
  )

  it.effect("lists names that are referenced but have no page, titled as written", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          ...graph,
          upsertBlock(blockId(9), journal, "sowed tomatoes #Greenhouse", { updatedAt: 3000 }),
          upsertBlock(blockId(10), notes, "see [[Seed Inventory]] and #greenhouse."),
          upsertBlock(blockId(11), notes, "```css\na {\n  color: #3a7d44;\n}\n```"),
          upsertBlock(blockId(12), notes, "#+BEGIN_QUERY\n{}\n#+END_QUERY"),
          upsertBlock(blockId(13), notes, "", {
            props: {
              "ls-type": "whiteboard-shape",
              "logseq.tldraw.shape": '{"type":"box","fill":"#ff0000","label":"[[Not a link]]"}',
            },
          }),
        ])
        assert.deepStrictEqual(yield* index.referencedPages, [
          {
            name: "greenhouse",
            title: "Greenhouse",
            tag: true,
            backlinks: 2,
            created: 1000,
            updated: 3000,
          },
          {
            name: "other",
            title: "other",
            tag: false,
            backlinks: 1,
            created: 1000,
            updated: 1000,
          },
          {
            name: "seed inventory",
            title: "Seed Inventory",
            tag: false,
            backlinks: 1,
            created: 1000,
            updated: 1000,
          },
        ])
        yield* index.apply([upsertPage(pageId(4), "Greenhouse")])
        assert.deepStrictEqual(
          (yield* index.referencedPages).map((page) => page.name),
          ["other", "seed inventory"],
        )
      }),
    ),
  )

  it.effect("builds the page graph: every page, names only referenced, and the links between", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          ...graph,
          upsertPage(pageId(4), "Project/Beds"),
          upsertBlock(blockId(9), pageId(4), "raised [[Project]] beds #Greenhouse"),
        ])
        const { pages, links } = yield* index.pagesGraph
        assert.deepStrictEqual(
          pages.map((page) => [page.name, page.exists, page.tag, page.day]),
          [
            ["notes", true, false, null],
            ["oct 6th, 2026", true, false, 20_261_006],
            ["project", true, true, null],
            ["project/beds", true, false, null],
            ["greenhouse", false, true, null],
            ["other", false, false, null],
          ],
        )
        assert.deepStrictEqual(
          links.toSorted((left, right) => left.join(",").localeCompare(right.join(","))),
          [
            ["notes", "other"],
            ["notes", "project"],
            ["oct 6th, 2026", "project"],
            ["project/beds", "greenhouse"],
            ["project/beds", "project"],
          ],
        )
      }),
    ),
  )

  it.effect("counts the blocks that reference each block", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const target = "0192a5c4-7e10-7a3b-9c4d-5e6f70819203"
        yield* index.apply([
          ...graph,
          upsertBlock(blockId(9), notes, `see ((${target})) and ((${target.toUpperCase()}))`),
          upsertBlock(blockId(10), notes, `{{embed ((${target}))}}`),
          upsertBlock(blockId(11), notes, "no refs ((here))"),
        ])
        assert.deepStrictEqual(yield* index.blockRefCounts, { [target]: 2 })
      }),
    ),
  )

  it.live("lists the blocks that reference a block, live", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const target = blockId(1).toUpperCase()
        yield* index.apply(graph)

        const updates = yield* Stream.toQueue(index.watchBlockReferences(target), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(updates), [])
        yield* index.apply([upsertBlock(blockId(9), journal, `see ((${blockId(1)}))`)])
        assert.deepStrictEqual(ids(yield* Queue.take(updates)), [blockId(9)])
        yield* index.apply([upsertBlock(blockId(10), notes, `{{embed ((${target}))}}`)])
        assert.deepStrictEqual(ids(yield* Queue.take(updates)), [blockId(9), blockId(10)])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("live backlinks wake for the page's own refs and aliases, not for other edits", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)

        const updates = yield* Stream.toQueue(index.watchBacklinks(notes), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(updates), [])
        yield* index.apply([upsertBlock(blockId(9), journal, "plain words about notes")])
        yield* index.apply([upsertBlock(blockId(10), journal, "see [[Project]] again")])
        yield* Effect.sleep("20 millis")
        assert.strictEqual(yield* Queue.size(updates), 0)
        yield* index.apply([upsertBlock(blockId(9), journal, "about [[Notes]]")])
        assert.deepStrictEqual(ids(yield* Queue.take(updates)), [blockId(9)])
        yield* index.apply([upsertPage(notes, "Notes", { alias: "jottings" })])
        yield* index.apply([upsertBlock(blockId(11), project, "#jottings")])
        assert.deepStrictEqual(ids(yield* Queue.take(updates)), [blockId(9), blockId(11)])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("live backlinks reach a name that has no page yet", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)

        const updates = yield* Stream.toQueue(index.watchBacklinksToName("Visual Check"), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(updates), [])
        yield* index.apply([upsertBlock(blockId(9), notes, "needs a #[[visual check]]")])
        assert.deepStrictEqual(yield* Queue.take(updates), [
          { blockId: blockId(9), pageId: notes, text: "needs a #[[visual check]]" },
        ])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("live unlinked references and page stats follow text edits", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)

        const unlinked = yield* Stream.toQueue(index.watchUnlinkedReferences(notes), {
          capacity: "unbounded",
        })

        const stats = yield* Stream.toQueue(index.watchPageStats, { capacity: "unbounded" })

        const updatedNotes = (all: ReadonlyArray<{ readonly pageId: PageId; updated: unknown }>) =>
          all.find((stat) => stat.pageId === notes)?.updated

        assert.deepStrictEqual(yield* Queue.take(unlinked), [])
        assert.strictEqual(updatedNotes(yield* Queue.take(stats)), 1000)
        yield* index.apply([
          upsertBlock(blockId(7), notes, "Deploy on Friday", { updatedAt: 7000 }),
        ])
        assert.strictEqual(updatedNotes(yield* Queue.take(stats)), 7000)
        yield* Effect.sleep("20 millis")
        assert.strictEqual(yield* Queue.size(unlinked), 0)
        yield* index.apply([upsertBlock(blockId(9), journal, "check the notes later")])
        assert.deepStrictEqual(yield* Queue.take(unlinked), [
          { blockId: blockId(9), pageId: journal, text: "check the notes later" },
        ])
      }).pipe(Effect.scoped),
    ),
  )

  it.effect("searches blocks by word prefix and pages by name or alias", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        const found = yield* index.search("deploy")
        assert.deepStrictEqual(found.pages, [])
        assert.deepStrictEqual(found.blocks.map((hit) => hit.text).toSorted(), [
          "Deploy the app on Friday",
          "deployment checklist",
        ])
        assert.deepStrictEqual((yield* index.search("PROJ")).pages, [
          { pageId: project, title: "Project" },
        ])
        assert.deepStrictEqual(yield* index.search("oct 6"), {
          pages: [{ pageId: journal, title: "Oct 6th, 2026" }],
          blocks: [],
        })
        assert.deepStrictEqual(yield* index.search('app "fri'), {
          pages: [],
          blocks: [{ blockId: blockId(7), pageId: notes, text: "Deploy the app on Friday" }],
        })
        assert.deepStrictEqual(yield* index.search("deploy", { page: journal }), {
          pages: [],
          blocks: [],
        })
        assert.deepStrictEqual(yield* index.search("app", { page: notes }), {
          pages: [],
          blocks: [{ blockId: blockId(7), pageId: notes, text: "Deploy the app on Friday" }],
        })
      }),
    ),
  )

  it.effect("moves a whole subtree when its root moves to another page", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        yield* index.apply([
          { _tag: "BlockMoved", blockId: blockId(7), pageId: project, parentId: blockId(1) },
        ])
        assert.deepStrictEqual(
          yield* index.query(
            "SELECT b.id, p.name_lc, parent.id FROM blocks b JOIN pages p ON p.rid = b.page JOIN blocks parent ON parent.rid = b.parent WHERE b.content LIKE '%deploy%' ORDER BY b.rid",
          ),
          [
            [blockId(7), "project", blockId(1)],
            [blockId(8), "project", blockId(7)],
          ],
        )
      }),
    ),
  )

  it.effect("deleting a page removes its blocks from every table", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        yield* index.apply([{ _tag: "PageDeleted", pageId: notes }])
        assert.deepStrictEqual(
          yield* index.query(
            "SELECT (SELECT count(*) FROM blocks), (SELECT count(*) FROM refs), (SELECT count(*) FROM props), (SELECT count(*) FROM pages), (SELECT count(*) FROM fts WHERE fts MATCH 'deploy')",
          ),
          [[4, 4, 0, 2, 0]],
        )
      }),
    ),
  )

  it.effect("a deleted page and its descendants cannot be reused by later events in a batch", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const family = [
          upsertPage(notes, "Notes"),
          upsertBlock(blockId(1), notes, "root"),
          upsertBlock(blockId(2), notes, "child", { parentId: blockId(1) }),
        ]

        const missingParent = yield* index
          .apply([
            ...family,
            { _tag: "BlockDeleted", blockId: blockId(1), pageId: notes },
            upsertBlock(blockId(3), notes, "orphan", { parentId: blockId(2) }),
          ])
          .pipe(Effect.flip)

        assert.include(missingParent.message, `block ${blockId(2)} is not indexed`)

        const missingPage = yield* index
          .apply([
            ...family,
            { _tag: "PageDeleted", pageId: notes },
            upsertBlock(blockId(4), notes, "orphan"),
          ])
          .pipe(Effect.flip)

        assert.include(missingPage.message, `page ${notes} is not indexed`)
        assert.deepStrictEqual(yield* index.query("SELECT count(*) FROM blocks"), [[0]])
      }),
    ),
  )

  it.effect("rejects a batch whose blocks arrive before their page, and keeps the old state", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([upsertPage(notes, "Notes")])

        const error = yield* index
          .apply([
            upsertBlock(blockId(1), notes, "fine"),
            upsertBlock(blockId(2), journal, "orphan"),
          ])
          .pipe(Effect.flip)

        assert.strictEqual(
          error.message,
          `page ${journal} is not indexed: send its PageUpserted before its blocks`,
        )
        assert.deepStrictEqual(yield* index.query("SELECT count(*) FROM blocks"), [[0]])
      }),
    ),
  )

  it.effect("reports bad SQL as an IndexError", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const error = yield* index.query("SELECT * FROM nope").pipe(Effect.flip)
        assert.strictEqual(error._tag, "IndexError")
        assert.include(error.message, "no such table: nope")
      }),
    ),
  )

  it.live("re-runs a live query only when a key it reads changes", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([upsertPage(notes, "Notes"), upsertBlock(blockId(1), notes, "TODO a")])
        const results = yield* Stream.toQueue(index.watch(todos), { capacity: "unbounded" })
        assert.deepStrictEqual(yield* Queue.take(results), [[1]])
        yield* index.apply([upsertBlock(blockId(2), notes, "plain text")])
        yield* index.apply([upsertBlock(blockId(1), notes, "TODO a, edited")])
        yield* Effect.sleep("20 millis")
        yield* index.apply([upsertBlock(blockId(2), notes, "TODO plain text")])
        assert.deepStrictEqual(yield* Queue.take(results), [[2]])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("wakes a keyed live query only for its own value", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([upsertPage(notes, "Notes")])

        const release = yield* Stream.toQueue(
          index.watch({
            sql: "SELECT count(*) FROM refs WHERE target = 'release' AND tag = 1",
            params: [],
            reads: ["tag:release"],
          }),
          { capacity: "unbounded" },
        )

        assert.deepStrictEqual(yield* Queue.take(release), [[0]])
        yield* index.apply([upsertBlock(blockId(1), notes, "#other")])
        yield* Effect.sleep("20 millis")
        yield* index.apply([upsertBlock(blockId(1), notes, "#other #release")])
        assert.deepStrictEqual(yield* Queue.take(release), [[1]])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("skips edits outside the result, but re-runs when a block enters or leaves", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([upsertPage(notes, "Notes"), upsertBlock(blockId(1), notes, "plain")])
        const query = yield* Effect.fromResult(parseLogseqQuery("(and (task todo) (tag work))"))

        const results = yield* Stream.toQueue(index.watchQuery(query, { today: 20_261_006 }), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(results), [])
        yield* index.apply([upsertBlock(blockId(1), notes, "TODO plain")])
        yield* Effect.sleep("20 millis")
        yield* index.apply([upsertBlock(blockId(1), notes, "TODO #work")])
        assert.deepStrictEqual(yield* Queue.take(results), [[1]])
        yield* index.apply([upsertBlock(blockId(1), notes, "DONE #work")])
        assert.deepStrictEqual(yield* Queue.take(results), [])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("uses newly added aliases to match future edits in a running query", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          upsertPage(project, "Project"),
          upsertBlock(blockId(1), project, "plain"),
        ])
        const query = yield* Effect.fromResult(parseLogseqQuery("[[project]]"))

        const results = yield* Stream.toQueue(index.watchQuery(query, { today: 20_261_006 }), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(results), [])
        yield* index.apply([upsertPage(project, "Project", { alias: "proj" })])
        assert.deepStrictEqual(yield* Queue.take(results), [])
        yield* index.apply([upsertBlock(blockId(1), project, "see [[proj]]")])
        assert.deepStrictEqual(yield* Queue.take(results), [[1]])
        yield* index.apply([upsertPage(project, "Project")])
        assert.deepStrictEqual(yield* Queue.take(results), [])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("a changed ancestor can remove its children from live results", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          upsertPage(notes, "Notes"),
          upsertBlock(blockId(1), notes, "heading"),
          upsertBlock(blockId(2), notes, "TODO ship", { parentId: blockId(1) }),
        ])

        const query = yield* Effect.fromResult(
          parseLogseqQuery("(and (task todo) (not (under (task doing))))"),
        )

        const results = yield* Stream.toQueue(index.watchQuery(query, { today: 20_261_006 }), {
          capacity: "unbounded",
        })

        assert.deepStrictEqual(yield* Queue.take(results), [[2]])
        yield* index.apply([upsertBlock(blockId(1), notes, "DOING heading")])
        assert.deepStrictEqual(yield* Queue.take(results), [])
      }).pipe(Effect.scoped),
    ),
  )

  it.live("rebuild replaces everything and refreshes live queries", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        yield* index.apply([upsertBlock(blockId(9), notes, "TODO old")])
        const results = yield* Stream.toQueue(index.watch(todos), { capacity: "unbounded" })
        assert.deepStrictEqual(yield* Queue.take(results), [[1]])
        yield* index.rebuild(
          Stream.fromIterable([
            upsertPage(journal, "Oct 6th, 2026", {}, 20_261_006),
            upsertBlock(blockId(20), journal, "TODO x"),
            upsertBlock(blockId(21), journal, "TODO y", { parentId: blockId(20) }),
          ]),
        )
        assert.deepStrictEqual(yield* Queue.take(results), [[2]])
        assert.deepStrictEqual(yield* index.query("SELECT name_lc FROM pages"), [["oct 6th, 2026"]])
      }).pipe(Effect.scoped),
    ),
  )

  it.live(
    "start names every page as unwritten, and refresh writes them one by one, waking live queries once",
    () =>
      usingIndex(sqlite())((index) =>
        Effect.gen(function* () {
          const journalDay = upsertPage(journal, "Oct 6th, 2026", {}, 20_261_006)
          yield* index.start(pagesOf(journalDay, upsertPage(notes, "notes")))
          const owed = yield* index.unwritten
          const owing: Array<readonly [PageId, readonly PageId[]]> = []
          const results = yield* Stream.toQueue(index.watch(todos), { capacity: "unbounded" })
          assert.deepStrictEqual(yield* Queue.take(results), [[0]])
          yield* index.refresh(
            Stream.fromIterable([
              [journal, [journalDay, upsertBlock(blockId(20), journal, "TODO x")]],
              [notes, [upsertPage(notes, "notes"), upsertBlock(blockId(21), notes, "TODO y")]],
            ] as const),
            (page) => Effect.map(index.unwritten, (left) => void owing.push([page, left])),
          )
          assert.deepStrictEqual(yield* Queue.take(results), [[2]])
          assert.deepStrictEqual(yield* Queue.size(results), 0)
          assert.deepStrictEqual(
            [owed.toSorted(), owing, yield* index.unwritten],
            [
              [journal, notes].toSorted(),
              [
                [journal, [notes]],
                [notes, []],
              ],
              [],
            ],
          )
        }).pipe(Effect.scoped),
      ),
  )

  it.effect("an image keeps the pages not written yet, so a cut-off fill can go on", () =>
    Effect.gen(function* () {
      const image = yield* usingIndex(sqlite())((index) =>
        Effect.gen(function* () {
          yield* index.start(pagesOf(upsertPage(notes, "Notes"), upsertPage(project, "Project")))
          yield* index.refresh(
            Stream.make([
              notes,
              [upsertPage(notes, "Notes"), upsertBlock(blockId(1), notes, "x")],
            ] as const),
          )
          yield* index.owe([journal], Effect.succeed([]))

          return yield* index.image("v1")
        }),
      )

      const owed = yield* usingIndex(sqlite())((index) =>
        Effect.andThen(index.load(image), index.unwritten),
      )

      assert.deepStrictEqual(owed.toSorted(), [project, journal].toSorted())
    }),
  )

  it.effect("start and owe name pages first, so no page shows as only referenced", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const seen: Array<readonly string[]> = []

        const look = Effect.map(index.referencedPages, (pages) =>
          seen.push(pages.map((page) => page.name)),
        )

        yield* index.start(pagesOf(upsertPage(notes, "Notes"), upsertPage(project, "Project")))
        yield* index.refresh(
          Stream.fromIterable([
            [
              notes,
              [
                upsertPage(notes, "Notes"),
                upsertBlock(blockId(1), notes, "see [[Project]] and [[Later]]"),
              ],
            ],
            [project, [upsertPage(project, "Project"), upsertBlock(blockId(2), project, "plan")]],
          ] as const).pipe(Stream.tap(() => look)),
        )
        yield* index.owe(
          [notes, journal],
          pagesOf(upsertPage(notes, "Notes"), upsertPage(journal, "Later")),
        )
        yield* index.refresh(
          Stream.fromIterable([
            [notes, [upsertPage(notes, "Notes"), upsertBlock(blockId(1), notes, "see [[Later]]")]],
            [journal, [upsertPage(journal, "Later")]],
          ] as const).pipe(Stream.tap(() => look)),
        )
        yield* look
        assert.deepStrictEqual(seen, [[], ["later"], [], [], []])
      }),
    ),
  )

  it.effect("an image carries its rows and stamp into another index", () =>
    Effect.gen(function* () {
      const image = yield* usingIndex(sqlite())((index) =>
        Effect.andThen(index.apply(graph), index.image("v7")),
      )

      const loaded = yield* usingIndex(sqlite())((index) =>
        Effect.all([
          index.load(image),
          index.search("friday"),
          index.query("SELECT count(*) FROM blocks"),
          index.stamp,
        ]),
      )

      assert.deepStrictEqual(loaded, [
        Option.some("v7"),
        {
          pages: [],
          blocks: [{ blockId: blockId(7), pageId: notes, text: "Deploy the app on Friday" }],
        },
        [[8]],
        Option.some("v7"),
      ])
    }),
  )

  it.effect("saving a reopened index keeps the image independent of later edits", () =>
    Effect.gen(function* () {
      const image = yield* usingIndex(sqlite())((index) =>
        Effect.gen(function* () {
          yield* index.apply(graph)
          const first = yield* index.image("v1")
          const buffer = Buffer.concat([Buffer.of(0), first]).subarray(1)
          assert.deepStrictEqual(yield* index.load(buffer), Option.some("v1"))
          yield* index.apply([upsertBlock(blockId(7), notes, "Move the release to Monday")])
          const saved = yield* index.image("v2")
          yield* index.apply([upsertBlock(blockId(7), notes, "Move the release to Sunday")])

          return saved
        }),
      )

      yield* usingIndex(sqlite())((index) =>
        Effect.gen(function* () {
          assert.deepStrictEqual(yield* index.load(image), Option.some("v2"))
          assert.deepStrictEqual((yield* index.search("Monday")).blocks, [
            { blockId: blockId(7), pageId: notes, text: "Move the release to Monday" },
          ])
          assert.deepStrictEqual((yield* index.search("Sunday")).blocks, [])
        }),
      )
    }),
  )

  it.effect("an image it can't use leaves an empty index that still takes writes", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        const other = new DatabaseSync(":memory:")
        other.exec("CREATE TABLE pages (x); PRAGMA user_version = 999")

        const loads = [
          yield* index.load(new TextEncoder().encode("not a database")),
          yield* index.load(other.serialize()),
        ]

        other.close()
        yield* index.apply([upsertPage(notes, "Notes")])
        assert.deepStrictEqual(
          [loads, yield* index.query("SELECT count(*) FROM pages")],
          [[Option.none(), Option.none()], [[1]]],
        )
      }),
    ),
  )

  it.live(
    "fills a new page across batches and keeps links, search and ancestry correct after edits",
    () =>
      usingIndex(sqlite())((index) =>
        Effect.gen(function* () {
          const source = upsertPage(notes, "Notes")
          const target = upsertPage(project, "Project", { alias: "proj" })

          const root = upsertBlock(blockId(1), notes, "TODO [#A] [[Project]] #proj [[Notes]]", {
            props: { score: "4.5" },
          })

          const child = upsertBlock(blockId(258), notes, 'Needle "一"\n#Project', {
            parentId: blockId(1),
            updatedAt: 2000,
          })

          yield* index.start(pagesOf(source, target))

          const filler = Array.from({ length: 256 }, (_, i) =>
            upsertBlock(blockId(i + 2), notes, "body"),
          )

          yield* index.refresh(Stream.make([notes, [source, root, ...filler, child]] as const))
          assert.deepStrictEqual(
            yield* index.query("SELECT name, backlinks FROM pages ORDER BY name"),
            [
              ["Notes", 0],
              ["Project", 2],
            ],
          )
          assert.deepStrictEqual(yield* index.query("SELECT status, priority FROM tasks"), [
            ["todo", "a"],
          ])
          assert.deepStrictEqual(yield* index.query("SELECT key, value, num FROM props"), [
            ["score", "4.5", 4.5],
          ])
          assert.deepStrictEqual(
            yield* index.query("SELECT target, tag FROM refs ORDER BY target, tag"),
            [
              ["notes", 0],
              ["proj", 1],
              ["project", 0],
              ["project", 1],
            ],
          )
          assert.deepStrictEqual(
            yield* index.query(
              "SELECT b.id, p.id, b.created, b.updated FROM blocks b JOIN blocks p ON p.rid = b.parent",
            ),
            [[blockId(258), blockId(1), 1000, 2000]],
          )
          assert.deepStrictEqual((yield* index.search("needle")).blocks, [
            { blockId: blockId(258), pageId: notes, text: 'Needle "一"\n#Project' },
          ])
          yield* index.refresh(
            Stream.make([notes, [source, root, upsertBlock(blockId(2), notes, "body")]] as const),
          )
          assert.deepStrictEqual(
            yield* index.query("SELECT backlinks FROM pages WHERE name = 'Project'"),
            [[1]],
          )
          assert.deepStrictEqual((yield* index.search("needle")).blocks, [])
        }),
      ),
  )

  it.live("moves an already indexed block into a newly filled page without counting it twice", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply([
          upsertPage(project, "Project"),
          upsertBlock(blockId(1), project, "before"),
        ])
        const source = upsertPage(notes, "Notes")
        yield* index.refresh(
          Stream.make([
            notes,
            [
              source,
              upsertBlock(blockId(1), notes, "after [[Project]]"),
              upsertBlock(blockId(2), notes, "another"),
            ],
          ] as const),
        )
        assert.deepStrictEqual(
          yield* index.query(
            "SELECT p.name, b.content FROM blocks b JOIN pages p ON p.rid = b.page ORDER BY b.id",
          ),
          [
            ["Notes", "after [[Project]]"],
            ["Notes", "another"],
          ],
        )
        assert.deepStrictEqual(
          yield* index.query("SELECT backlinks FROM pages WHERE name = 'Project'"),
          [[1]],
        )
      }),
    ),
  )

  it.live("refresh rewrites whole pages: blocks gone from a page go, and a page gone goes", () =>
    usingIndex(sqlite())((index) =>
      Effect.gen(function* () {
        yield* index.apply(graph)
        const results = yield* Stream.toQueue(index.watch(todos), { capacity: "unbounded" })
        assert.deepStrictEqual(yield* Queue.take(results), [[0]])
        yield* index.refresh(
          Stream.fromIterable([
            [
              notes,
              [
                upsertPage(notes, "Notes"),
                upsertBlock(blockId(7), notes, "TODO deploy on Monday"),
                upsertBlock(blockId(4), notes, "moved here", { parentId: blockId(7) }),
              ],
            ],
            [project, []],
          ] as const),
        )
        assert.deepStrictEqual(yield* Queue.take(results), [[1]])
        assert.deepStrictEqual(
          yield* index.query(
            "SELECT p.name_lc, b.content FROM blocks b JOIN pages p ON p.rid = b.page ORDER BY b.id",
          ),
          [
            ["oct 6th, 2026", "worked on [[Project]]"],
            ["oct 6th, 2026", "child mentions [[project]]"],
            ["notes", "moved here"],
            ["notes", "TODO deploy on Monday"],
          ],
        )
      }).pipe(Effect.scoped),
    ),
  )
})

describe("node:sqlite file", () => {
  it.effect("keeps its rows across reopen, and starts empty when the schema version differs", () =>
    Effect.gen(function* () {
      const dir = mkdtempSync(join(tmpdir(), "seqno-index-"))
      const path = join(dir, "index.sqlite3")
      const reopened = () => usingIndex(layerNode(path))
      yield* reopened()((index) => index.apply(graph))
      assert.deepStrictEqual(
        yield* reopened()((index) => index.query("SELECT count(*) FROM blocks")),
        [[8]],
      )
      const raw = new DatabaseSync(path)
      raw.exec("PRAGMA user_version = 999")
      raw.close()
      assert.deepStrictEqual(
        yield* reopened()((index) => index.query("SELECT count(*) FROM blocks")),
        [[0]],
      )
      rmSync(dir, { recursive: true })
    }),
  )
})
