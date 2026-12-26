import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { BlockId, PageId } from "@seqno/domain"
import { openGraph } from "./support.ts"

const pageId = Schema.decodeUnknownSync(PageId)("01920000-0000-7000-8000-000000000001")
const parent = Schema.decodeUnknownSync(BlockId)("01920000-0000-7000-8000-0000000000a1")
const child = Schema.decodeUnknownSync(BlockId)("01920000-0000-7000-8000-0000000000a2")
const ideas = Schema.decodeUnknownSync(PageId)("01920000-0000-7000-8000-000000000002")
const idea = Schema.decodeUnknownSync(BlockId)("01920000-0000-7000-8000-0000000000a3")

const imported = {
  page: {
    id: pageId,
    name: "oct 6th, 2026",
    title: "Oct 6th, 2026",
    journalDay: 20_261_006,
    props: { icon: "sun" },
  },
  blocks: [
    { id: parent, pageId, parentId: null, text: "plan", collapsed: true, props: { status: "on" } },
    { id: child, pageId, parentId: parent, text: "see [[Ideas]]", collapsed: false, props: {} },
  ],
}

const second = {
  page: { id: ideas, name: "ideas", title: "Ideas", journalDay: null, props: {} },
  blocks: [
    { id: idea, pageId: ideas, parentId: null, text: "new idea", collapsed: false, props: {} },
  ],
}

describe("load", () => {
  it.effect("keeps the ids, journal day, props and nesting it is given", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const graph = yield* openGraph("1")
        const events = yield* graph.load([imported])
        assert.deepStrictEqual(
          events.map((event) => event._tag),
          ["PageUpserted", "BlockUpserted", "BlockUpserted"],
        )
        assert.deepStrictEqual(yield* graph.page(pageId), imported)
        assert.deepStrictEqual(yield* graph.block(child), imported.blocks[1])
      }),
    ),
  )

  it.effect("an import can defer indexing without changing the history or hiding blocks", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const eager = yield* openGraph("1")
        const later = yield* openGraph("2")
        const one = yield* eager.seed([imported, second])
        const two = yield* later.seed([imported, second], "deferred")
        assert.deepStrictEqual(two.events, [])
        assert.deepStrictEqual(two.update, one.update)
        assert.deepStrictEqual(yield* later.block(child), imported.blocks[1])
        assert.deepStrictEqual(yield* later.pageEvents(pageId), yield* eager.pageEvents(pageId))
        assert.deepStrictEqual(yield* later.pageEvents(ideas), yield* eager.pageEvents(ideas))

        const more = yield* later.seed(
          [
            {
              ...second,
              page: {
                ...second.page,
                title: "More",
                name: "more",
                id: PageId.make("01920000-0000-7000-8000-000000000003"),
              },
              blocks: [],
            },
          ],
          "deferred",
        )

        assert.deepStrictEqual(more.update, Option.none())
        assert.deepStrictEqual(
          more.events.map((event) => event._tag),
          ["PageUpserted"],
        )
      }),
    ),
  )

  it.effect(
    "a fresh import reports all its blocks and a later import reports only what it adds",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const graph = yield* openGraph("1")
          const first = yield* graph.seed([imported])
          const more = yield* graph.seed([second])
          assert.deepStrictEqual(
            first.events.flatMap((event) => (event._tag === "BlockUpserted" ? [event.block] : [])),
            imported.blocks,
          )
          assert.deepStrictEqual(
            more.events.flatMap((event) => (event._tag === "BlockUpserted" ? [event.block] : [])),
            second.blocks,
          )
          assert.deepStrictEqual(more.update, Option.none())
        }),
      ),
  )

  it.effect(
    "a fresh import reports both outlines under the surviving page when titles collide",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const graph = yield* openGraph("1")
          const duplicate = { ...second, page: { ...imported.page, id: ideas } }
          const { events } = yield* graph.seed([imported, duplicate])
          assert.deepStrictEqual(yield* graph.pages, [imported.page])
          assert.deepStrictEqual(
            events
              .flatMap((event) =>
                event._tag === "BlockUpserted" && event.block.pageId === pageId
                  ? [event.block.text]
                  : [],
              )
              .toSorted(),
            ["new idea", "plan", "see [[Ideas]]"],
          )
        }),
      ),
  )

  it.effect(
    "seeding the same pages on two devices writes the same ops, so merging adds nothing",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const left = yield* openGraph("1")
          const right = yield* openGraph("2")
          const fromLeft = yield* left.seed([imported, second])
          const fromRight = yield* right.seed([imported, second])

          if (Option.isNone(fromLeft.update) || Option.isNone(fromRight.update)) {
            return assert.fail("an empty graph seeds under its own writer")
          }

          assert.deepStrictEqual(fromLeft.update.value.bytes, fromRight.update.value.bytes)
          assert.notStrictEqual(fromLeft.update.value.peer, "1")
          const reopened = yield* openGraph("3", { updates: [fromLeft.update.value.bytes] })
          assert.deepStrictEqual(yield* reopened.roots, [
            { peer: fromLeft.update.value.peer, imported: true },
          ])
          assert.deepStrictEqual(yield* reopened.page(pageId), imported)
          assert.deepStrictEqual(yield* reopened.page(ideas), second)
          assert.deepStrictEqual(yield* left.merge([fromRight.update.value.bytes]), [])
          assert.deepStrictEqual(yield* left.page(pageId), imported)
          assert.deepStrictEqual(yield* left.page(ideas), second)
          assert.deepStrictEqual(yield* left.flush(() => Effect.void), Option.none())
          yield* left.dispatch({
            _tag: "EditText",
            blockId: child,
            from: 0,
            to: 0,
            insert: "go ",
          })
          const own = yield* left.flush(() => Effect.void)
          assert.deepStrictEqual(
            Option.map(own, (update) => update.peer),
            Option.some("1"),
          )
        }),
      ),
  )

  it.effect(
    "an import's first change says it is an import, and a device's own first edit doesn't",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const seeded = yield* openGraph("1")
          const fromSeed = yield* seeded.seed([imported])
          const fresh = yield* openGraph("2")
          yield* fresh.load([imported])
          assert.deepStrictEqual(
            { seeded: yield* seeded.roots, fresh: yield* fresh.roots },
            {
              seeded: [
                {
                  peer: Option.getOrElse(
                    Option.map(fromSeed.update, (one) => one.peer),
                    () => "",
                  ),
                  imported: true,
                },
              ],
              fresh: [{ peer: "2", imported: false }],
            },
          )
        }),
      ),
  )

  it.effect("cannot be undone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const graph = yield* openGraph("1")
        yield* graph.load([imported])
        assert.deepStrictEqual(yield* graph.dispatch({ _tag: "Undo" }), [])
        assert.deepStrictEqual(
          (yield* graph.pages).map((page) => page.title),
          ["Oct 6th, 2026"],
        )
      }),
    ),
  )
})
