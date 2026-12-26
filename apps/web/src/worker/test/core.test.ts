import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat as statFile,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { assert, describe, it } from "@effect/vitest"
import {
  Clock,
  Context,
  Effect,
  Fiber,
  Latch,
  Layer,
  Option,
  Queue,
  Schedule,
  Stream,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { RpcClient, RpcServer, RpcTest } from "effect/rpc"
import type { RpcGroup, RpcMessage } from "effect/rpc"
import { TestClock } from "effect/testing"
import { DeviceId, whiteboardProps } from "@seqno/domain"
import { Graph, PeerId, graphV2Layer, journalPageId, journalsByDay } from "@seqno/graph"
import { defaultConfig } from "@seqno/interop"
import { layerNode } from "@seqno/index/node"
import { AssetRpcs, CoreRpcs, PageRpcs, tabLock } from "@seqno/rpc"
import type { PageTree, SaveState } from "@seqno/rpc"
import { StorageFailed } from "@seqno/vault"
import type { Storage } from "@seqno/vault"
import { nodeStorage } from "@seqno/vault/node"
import { RealCore } from "../core.ts"
import { layerGitDeviceMemory } from "../git.ts"
import { demoGraph } from "../demo.ts"
import { developerGraph } from "../developer.ts"
import { journalDayOf, todaysJournal } from "../journal.ts"
import { GraphLocks, layerWebLocks } from "../lock.ts"
import type { Layout } from "../layout.ts"
import { memoryMirrorStore } from "../mirror-store.ts"
import type { MirrorStore } from "../mirror-store.ts"
import { Device, GraphPlaces, storageFolder } from "../place.ts"
import type { IndexFile, Starter } from "../place.ts"
import { until } from "./clock.ts"

const fixture = fileURLToPath(
  new URL("../../../../../fixtures/graphs/og-syntax-mix/", import.meta.url),
)

const layout: Layout = process.env["SEQNO_GRAPH"] === "v2" ? "TreePerPage" : "OneTree"

const graphLayer = layout === "TreePerPage" ? graphV2Layer : Graph.layer

const incoming = (pages: readonly PageTree[]) =>
  layout === "TreePerPage" ? journalsByDay(pages) : pages

const logOf = (root: string) => (layout === "TreePerPage" ? join(root, "edit-log") : root)

const WebCrypto = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make((size) => globalThis.crypto.getRandomValues(new Uint8Array(size))),
)

const savedIndexes = new Map<string, Uint8Array>()

const indexFileOf = (key: string): IndexFile => ({
  read: Effect.sync(() => Option.fromUndefinedOr(savedIndexes.get(key))),
  write: (image) => Effect.sync(() => void savedIndexes.set(key, image)),
})

const editSavedIndex = (key: string, sql: string) =>
  Effect.sync(() => {
    const db = new DatabaseSync(":memory:")
    db.deserialize(savedIndexes.get(key) ?? assert.fail(`no index saved for ${key}`))
    db.exec(sql)
    savedIndexes.set(key, db.serialize())
    db.close()
  })

const POISON_VOICE_NOTE = `
DELETE FROM fts WHERE rowid = (SELECT rid FROM blocks WHERE content = 'I recorded a [[voice note]].');
INSERT INTO fts (rowid, content) SELECT rid, 'poison' FROM blocks WHERE content = 'I recorded a [[voice note]].';`

const HEADINGS_BLOCKS = `SELECT b.rid FROM blocks b JOIN pages p ON p.rid = b.page WHERE p.name_lc = 'headings'`

const HEADINGS_NOT_WRITTEN = `
INSERT INTO unwritten SELECT id FROM pages WHERE name_lc = 'headings';
DELETE FROM fts WHERE rowid IN (${HEADINGS_BLOCKS});
DELETE FROM refs WHERE block IN (${HEADINGS_BLOCKS});
DELETE FROM props WHERE block IN (${HEADINGS_BLOCKS});
DELETE FROM tasks WHERE block IN (${HEADINGS_BLOCKS});
DELETE FROM blocks WHERE rid IN (${HEADINGS_BLOCKS});`

const mirrorStores = new Map<string, MirrorStore>()

const mirrorStoreOf = (key: string): MirrorStore => {
  const found = mirrorStores.get(key) ?? memoryMirrorStore()
  mirrorStores.set(key, found)

  return found
}

const modifiedAt = (root: string, path: string) =>
  Effect.map(
    Effect.option(Effect.promise(async () => await statFile(join(root, ...path.split("/"))))),
    (found) => Option.match(found, { onNone: () => 0, onSome: (info) => info.mtimeMs }),
  )

const fileOf = (storage: Storage["Service"], root: string) => (path: string) =>
  Effect.flatMap(storage.read(path), (bytes) =>
    Effect.map(
      modifiedAt(root, path),
      (lastModified) =>
        new File([new Uint8Array(bytes)], path.split("/").at(-1) ?? path, { lastModified }),
    ),
  )

const coreLayer = (
  root: string,
  starter: Starter | null,
  device = "laptop",
  storage: Storage["Service"] = nodeStorage(root),
  locks: Layer.Layer<GraphLocks> = layerWebLocks,
  placeLayout = layout,
) =>
  RealCore.pipe(
    Layer.provide(
      Layer.succeed(GraphPlaces, {
        open: () =>
          Effect.succeed({
            storage,
            file: fileOf(storage, root),
            changed: Stream.empty,
            layout: placeLayout,
            synced: true,
            sqlite: layerNode(),
            indexFile: indexFileOf(`${device}:${root}`),
            mirrorStore: mirrorStoreOf(`${device}:${root}`),
            starter,
          }),
        forget: () => Effect.sync(() => void savedIndexes.delete(`${device}:${root}`)),
      }),
    ),
    Layer.provide(Layer.succeed(Device, { device: DeviceId.make(device), formerPeers: [] })),
    Layer.provide(layerGitDeviceMemory),
    Layer.provide(locks),
    Layer.provide(WebCrypto),
  )

const AllRpcs = CoreRpcs.merge(PageRpcs, AssetRpcs)

const coreOn = (
  root: string,
  starter: Starter | null = null,
  device = "laptop",
  placeLayout = layout,
) =>
  Effect.gen(function* () {
    const handlers = yield* Layer.build(
      coreLayer(root, starter, device, nodeStorage(root), layerWebLocks, placeLayout),
    )

    return yield* Effect.provide(RpcTest.makeClient(AllRpcs), handlers)
  })

const tabsOn = (
  root: string,
  storage: Storage["Service"] = nodeStorage(root),
  locks: Layer.Layer<GraphLocks> = layerWebLocks,
) =>
  Effect.gen(function* () {
    const handlers = yield* Layer.build(coreLayer(root, null, "laptop", storage, locks))

    const replies = new Map<
      number,
      (message: RpcMessage.FromServer<RpcGroup.Rpcs<typeof AllRpcs>>) => Effect.Effect<void>
    >()

    const server = yield* Effect.provide(
      RpcServer.makeNoSerialization(AllRpcs, {
        onFromServer: (message) => replies.get(message.clientId)?.(message) ?? Effect.void,
      }),
      handlers,
    )

    return (id: number) =>
      Effect.gen(function* () {
        const made = yield* RpcClient.makeNoSerialization(AllRpcs, {
          supportsAck: true,
          onFromClient: ({ message }) => server.write(id, message),
        })

        replies.set(id, made.write)

        return made.client
      })
  })

const holdLock = (name: string) =>
  Effect.gen(function* () {
    const release = yield* Latch.make(false)
    const granted = yield* Latch.make(false)
    yield* Effect.addFinalizer(() => release.open)
    void navigator.locks.request(name, async () => {
      granted.openUnsafe()

      await Effect.runPromise(release.await)
    })
    yield* granted.await

    return release.open
  })

const heldLocks = Effect.map(
  Effect.promise(async () => await navigator.locks.query()),
  ({ held }) => (held ?? []).flatMap((info) => (info.name === undefined ? [] : [info.name])),
)

const tempFolder = (prefix: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => await mkdtemp(join(tmpdir(), prefix))),
    (root) =>
      Effect.promise(async () => {
        await rm(root, { recursive: true, force: true })
      }),
  )

const copyOfFixture = Effect.tap(tempFolder("seqno-core-"), (root) =>
  Effect.promise(async () => {
    await cp(fixture, root, { recursive: true })
  }),
)

const emptyFolder = tempFolder("seqno-starter-")

const forwardRefs = fileURLToPath(
  new URL("../../../../../fixtures/graphs/forward-block-refs/", import.meta.url),
)

const tour = (version: number, line: string): Starter => ({
  version,
  files: [{ path: "pages/Welcome.md", text: `- ${line}` }],
})

const welcomeOn = (root: string, starter: Starter | null) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* coreOn(root, starter)
      yield* core.OpenGraph({ graph: "demo" })
      const pages = yield* core.GetPages()
      const welcome = pages.find((page) => page.title === "Welcome")

      if (welcome === undefined) {
        return pages.map((page) => page.title).toSorted()
      }

      return (yield* core.GetPage({ pageId: welcome.id })).blocks.map((block) => block.text)
    }),
  )

const editWelcome = (root: string, starter: Starter) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* coreOn(root, starter)
      yield* core.OpenGraph({ graph: "demo" })
      const pages = yield* core.GetPages()
      const welcome = yield* core.GetPage({ pageId: named(pages, "Welcome").id })
      const first = welcome.blocks[0] ?? assert.fail("Welcome has no block")
      yield* core.Dispatch({
        command: { _tag: "EditText", blockId: first.id, from: 0, to: 0, insert: "my " },
      })
      yield* core.OpenGraph({ graph: "demo" })
    }),
  )

const treeTitles = (trees: ReadonlyArray<{ readonly page: { readonly title: string } }>) =>
  trees.map((tree) => tree.page.title).toSorted()

const named = <A extends { readonly title: string }>(items: readonly A[], title: string) =>
  items.find((item) => item.title === title) ?? assert.fail(`no page titled ${title}`)

const pagesOn = (root: string, device: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* coreOn(root, null, device)
      yield* core.OpenGraph({ graph: "og" })
      const pages = yield* core.GetPages()
      const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })

      return {
        titles: pages.map((page) => page.title).toSorted(),
        tasks: tasks.blocks.map((block) => block.text),
      }
    }),
  )

describe("the core worker on the real graph, vault and index", () => {
  it.effect(
    "lists custom page directories without walking hidden files, assets or Git objects",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* emptyFolder
          const storage = nodeStorage(root)
          const visited: string[] = []

          const files = [
            ".git/objects/big",
            "assets/video.mov",
            "notes/text/hidden/secret.md",
            "notes/text/Visible.md",
            "notes/unrelated/private.md",
            "journals/2026_10_05.md",
            "logseq/config.edn",
          ]

          for (const path of files) {
            yield* storage.write(path, new TextEncoder().encode("- contents"))
          }

          const folder = storageFolder(
            {
              ...storage,
              list: (path) =>
                Effect.suspend(() => {
                  visited.push(path)

                  return storage.list(path)
                }),
            },
            { ...defaultConfig, pagesDirectory: "notes/text", hidden: ["notes/text/hidden"] },
          )

          assert.deepStrictEqual(yield* folder.list, [
            "journals/2026_10_05.md",
            "logseq/config.edn",
            "notes/text/Visible.md",
          ])
          assert.deepStrictEqual(visited.toSorted(), [
            "",
            "journals",
            "logseq",
            "notes",
            "notes/text",
          ])
        }),
      ),
  )

  it.effect(
    "the Getting started graph imports whole, every link has a page and its queries match",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const today = journalDayOf(yield* Clock.currentTimeMillis)
          const core = yield* coreOn(yield* emptyFolder, { version: 1, files: demoGraph(today) })
          yield* core.OpenGraph({ graph: "demo" })
          const pages = yield* core.GetPages()
          assert.deepStrictEqual(
            pages
              .filter((page) => page.journalDay === null)
              .map((page) => page.title)
              .toSorted(),
            [
              "Aliases",
              "As We May Think",
              "Basil",
              "Block refs and embeds",
              "Compost",
              "Contents",
              "Digital gardens",
              "Garden",
              "Getting started",
              "Harvest log",
              "Ideas",
              "Linking",
              "Namespaces",
              "Properties",
              "Queries",
              "Reading list",
              "Tasks",
              "Three Sisters",
              "Tomatoes",
              "projects/Cold frame",
              "projects/Seed swap",
              "recipes/Basil pesto",
              "recipes/Roasted tomato sauce",
            ],
          )
          assert.strictEqual(pages.filter((page) => page.journalDay !== null).length, 15)
          const trees = yield* Effect.forEach(pages, (page) => core.GetPage({ pageId: page.id }))
          assert.deepStrictEqual(
            trees
              .filter((tree) => !tree.blocks.some((block) => block.text.trim() !== ""))
              .map((tree) => tree.page.title),
            [],
          )

          const referenced = yield* core
            .WatchReferencedPages()
            .pipe(Stream.take(1), Stream.runCollect)

          assert.deepStrictEqual(
            referenced.flat().map((page) => page.name),
            ["question"],
          )
          const blocks = trees.flatMap((tree) => tree.blocks)
          const ids = new Set(blocks.flatMap((block) => [block.id, block.props["id"] ?? ""]))

          const refs = blocks.flatMap((block) =>
            [...block.text.matchAll(/\(\(([0-9a-f-]{36})\)\)/gu)].map((match) => match[1] ?? ""),
          )

          assert.strictEqual(refs.length, 7)
          assert.deepStrictEqual(
            refs.filter((ref) => !ids.has(ref)),
            [],
          )

          const results = (query: string) =>
            core.WatchQuery({ query }).pipe(
              Stream.take(1),
              Stream.runCollect,
              Effect.map((found) =>
                found.flatMap((result) =>
                  result._tag === "BlockRows"
                    ? result.blocks.map((block) => block.text.split("\n")[0] ?? "")
                    : result.pages.map((page) => page.title),
                ),
              ),
            )

          assert.deepStrictEqual((yield* results("{{query (task NOW DOING)}}")).toSorted(), [
            "DOING Type `/` for dates, priorities, headings, code blocks and more",
            "NOW [Braiding Sweetgrass](https://en.wikipedia.org/wiki/Braiding_Sweetgrass)",
          ])
          assert.deepStrictEqual(
            (yield* results("{{query (and [[harvest]] (between -7d today))}}")).toSorted(),
            [
              "Far too many at once. Next time, sow a short row every two weeks instead of one long one: [succession planting](https://en.wikipedia.org/wiki/Succession_planting).",
              "Picked 1.4 kg of tomatoes, the most in one go so far #harvest",
              "Pulled the first radishes #harvest",
              "The basil was about to flower, so it all came in at once #harvest",
            ],
          )
          assert.deepStrictEqual(
            (yield* results("{{query (property crop [[Tomatoes]])}}")).toSorted(),
            [
              "First ripe tomato! One Sungold, eaten standing next to the bed #harvest",
              "Picked 1.4 kg of tomatoes, the most in one go so far #harvest",
            ],
          )
          assert.deepStrictEqual(
            (yield* results(
              "{{query (and (task TODO DOING) (task.deadline <= +14d))}}",
            )).toSorted(),
            ["TODO [#A] Hinge the window onto the frame", "TODO [#B] Bring the seeds to the swap"],
          )
          assert.deepStrictEqual(
            (yield* results("{{query (and (namespace projects) (task TODO DOING))}}")).toSorted(),
            [
              "TODO Cut the boards so the back is taller than the front, for a sloping lid that sheds rain",
              "TODO Label the envelopes: variety, year, plot 14",
              "TODO [#A] Hinge the window onto the frame",
              "TODO [#B] Bring the seeds to the swap",
            ],
          )
          assert.deepStrictEqual(yield* results("LIST WHERE task.status = waiting"), [
            "WAITING Hear back from the garden committee about a second tap at the far end",
          ])
          assert.deepStrictEqual(
            (yield* results("{{query (page-property type recipe)}}")).toSorted(),
            ["recipes/Basil pesto", "recipes/Roasted tomato sauce"],
          )
          assert.deepStrictEqual(
            (yield* results("{{query (page-property type plant)}}")).toSorted(),
            ["Basil", "Three Sisters", "Tomatoes"],
          )
        }),
      ),
  )

  it.effect(
    "the developer demo graph imports whole, its block refs resolve and its queries match",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const today = journalDayOf(yield* Clock.currentTimeMillis)

          const core = yield* coreOn(yield* emptyFolder, {
            version: 1,
            files: developerGraph(today),
          })

          yield* core.OpenGraph({ graph: "developer" })
          const pages = yield* core.GetPages()
          assert.deepStrictEqual(
            pages
              .filter((page) => page.journalDay === null)
              .map((page) => page.title)
              .toSorted(),
            [
              "About this graph",
              "Anthony Fu",
              "Brian Klaas",
              "CGP Grey",
              "CRDTs",
              "Contents",
              "Emil Kowalski",
              "Historia Civilis",
              "Jacob Geller",
              "Martin Kleppmann",
              "Quinn's Ideas",
              "Rome",
              "Ryan Norbauer",
              "SF",
              "ThePrimeagen",
              "Theo Browne",
              "Wes Billman",
              "dark mode",
              "design",
              "exurb1a",
              "history",
              "keyboards",
              "learning to code",
              "making things",
              "motion design",
              "naming",
              "notes apps",
              "open source",
              "people",
              "philosophy",
              "projects/PATCH.md",
              "projects/assistant-ui",
              "projects/astro-fouc-killer",
              "projects/autofork",
              "projects/better-github-skill",
              "projects/brand-it",
              "projects/codexbar",
              "projects/comet-kvm-plugin",
              "projects/commonplace",
              "projects/detour",
              "projects/dotfiles",
              "projects/enclave",
              "projects/fastgpt",
              "projects/herdr-drovr",
              "projects/hex",
              "projects/hex-keyboard",
              "projects/hex-voice",
              "projects/oomph",
              "projects/openleaf",
              "projects/persistence-scope.nvim",
              "projects/pigeon",
              "projects/portfolio",
              "projects/prompt-picker",
              "projects/react-shiki",
              "projects/retake",
              "projects/said",
              "projects/seqno",
              "projects/seqno/numbers",
              "projects/speed",
              "projects/survay",
              "projects/textpeek",
              "projects/vim-herdr-navigator",
              "prompting",
              "racing",
              "reading",
              "review",
              "sci-fi",
              "snippets",
              "systems of power",
              "terminal",
              "watching",
            ],
          )
          assert.strictEqual(pages.filter((page) => page.journalDay !== null).length, 270)

          const blocks = (yield* Effect.forEach(pages, (page) =>
            core.GetPage({ pageId: page.id }),
          )).flatMap((tree) => tree.blocks)

          const ids = new Set(blocks.flatMap((block) => [block.id, block.props["id"] ?? ""]))

          const refs = blocks.flatMap((block) =>
            [...block.text.matchAll(/\(\(([0-9a-f-]{36})\)\)/gu)].map((match) => match[1] ?? ""),
          )

          assert.strictEqual(refs.length, 29)
          assert.deepStrictEqual(
            refs.filter((ref) => !ids.has(ref)),
            [],
          )

          const texts = (query: string) =>
            core.WatchQuery({ query }).pipe(
              Stream.take(1),
              Stream.runCollect,
              Effect.map((results) =>
                results.flatMap((result) =>
                  result._tag === "BlockRows" ? result.blocks.map((block) => block.text) : [],
                ),
              ),
            )

          assert.deepStrictEqual((yield* texts("{{query (task NOW DOING)}}")).toSorted(), [
            "DOING the hex keyboard on the iPhone Duo, in every pose [[projects/hex-keyboard]]",
            "NOW seqno: whiteboards, flashcards and plugins, the Logseq features still to build [[projects/seqno]]",
          ])

          const fall = yield* texts(
            "{{query (and [[decision]] (between [[Sep 15th, 2026]] [[Nov 3rd, 2026]]))}}",
          )

          assert.isAbove(fall.length, 80)
          assert.include(fall.join("\n"), "this graph keeps real dates")

          const decided = (project: string) =>
            Effect.map(
              texts(`{{query (and [[decision]] [[${project}]])}}`),
              (rows) => rows.filter((text) => text.includes(`#decision #${project}`)).length,
            )

          assert.deepStrictEqual(
            yield* Effect.forEach(
              [
                "seqno",
                "react-shiki",
                "autofork",
                "hex",
                "hex-keyboard",
                "portfolio",
                "assistant-ui",
                "openleaf",
                "fastgpt",
                "commonplace",
                "pigeon",
                "dotfiles",
                "patch-md",
                "detour",
                "enclave",
                "said",
                "better-github-skill",
                "persistence-scope",
                "vim-herdr-navigator",
                "brand-it",
                "retake",
                "comet-kvm",
                "hex-voice",
                "oomph",
                "speed",
                "textpeek",
                "survay",
                "herdr-drovr",
                "astro-fouc-killer",
                "codexbar",
                "prompt-picker",
              ],
              decided,
            ),
            [
              23, 20, 16, 15, 14, 13, 8, 5, 5, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1,
              1, 1, 1, 1,
            ],
          )
        }),
      ),
  )

  it.effect(
    "imports a Logseq folder on first open and writes the import and the new journal as two files",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* copyOfFixture
          const core = yield* coreOn(root)
          const opened = yield* core.OpenGraph({ graph: "og" })
          const pages = yield* core.GetPages()

          const titles = pages
            .filter((page) => page.journalDay === null || page.journalDay === 20_250_309)
            .map((page) => page.title)
            .toSorted()

          assert.deepStrictEqual(titles, [
            "Café NFD",
            "Mar 9th, 2025",
            "Title Property Wins",
            "crlf line endings",
            "headings",
            "no trailing newline",
            "project/Alpha",
            "project/Beta",
            "queries",
            "tasks",
            "two-space indent",
          ])
          assert.deepStrictEqual(opened.skipped, [])
          const journal = yield* core.GetPage({ pageId: named(pages, "Mar 9th, 2025").id })
          assert.deepStrictEqual(
            journal.blocks.map((block) => block.text),
            [
              "journal links to [[project/Alpha]] and [[Alpha Project]]",
              "journal uses a namespaced tag #project/Alpha",
              "time-tracked task\n:LOGBOOK:\nCLOCK: [2025-03-09 Sun 10:00:00]--[2025-03-09 Sun 10:30:00] =>  00:30:00\n:END:",
            ],
          )

          const written = yield* Effect.promise(
            async () => await readdir(join(logOf(root), "updates", "laptop")),
          )

          assert.deepStrictEqual(
            written.map((name) => name.replace(/^\d+-/u, "<peer>-")),
            ["<peer>-0.loro", "<peer>-0.loro"],
          )
        }),
      ),
  )

  it.effect("a ref to a block by its Logseq id:: reaches that block on another page", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* tempFolder("seqno-refs-")
        yield* Effect.promise(async () => {
          await cp(forwardRefs, root, { recursive: true })
        })
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const target = yield* core.GetBlockByRef({ uuid: "66666666-6666-4666-8666-666666666602" })
        assert.deepStrictEqual(
          [target.text, target.pageId],
          ["forward target nested", named(pages, "z target").id],
        )

        const upper = yield* core.GetBlockByRef({
          uuid: "66666666-6666-4666-8666-666666666601".toUpperCase(),
        })

        assert.strictEqual(upper.text, "forward target top level")
        assert.strictEqual(
          yield* core.GetBlockByRef({ uuid: upper.id }).pipe(Effect.map((block) => block.text)),
          "forward target top level",
        )

        const missing = yield* Effect.flip(
          core.GetBlockByRef({ uuid: "66666666-6666-4666-8666-000000000000" }),
        )

        assert.strictEqual(missing._tag, "BlockRefNotFound")
        const exported = yield* core.ExportPages({ from: [named(pages, "a source").id] })
        assert.deepStrictEqual(exported.map((tree) => tree.page.title).toSorted(), [
          "a source",
          "z target",
        ])
      }),
    ),
  )

  it.effect(
    "a demo graph keeps a visitor's edits until newer content ships, then starts over",
    () =>
      Effect.gen(function* () {
        const root = yield* emptyFolder
        yield* editWelcome(root, tour(1, "first tour"))
        assert.deepStrictEqual(yield* welcomeOn(root, tour(1, "first tour")), ["my first tour"])
        assert.deepStrictEqual(yield* welcomeOn(root, tour(2, "second tour")), ["second tour"])
        assert.deepStrictEqual(yield* welcomeOn(root, tour(2, "second tour")), ["second tour"])
      }),
  )

  it.effect("a demo graph opened before content versions existed starts over once", () =>
    Effect.gen(function* () {
      const root = yield* emptyFolder
      yield* Effect.promise(async () => {
        await mkdir(join(root, "pages"))
        await writeFile(join(root, "pages", "Welcome.md"), "- old tour")
      })
      assert.deepStrictEqual(yield* welcomeOn(root, null), ["old tour"])
      assert.deepStrictEqual(yield* welcomeOn(root, tour(1, "new tour")), ["new tour"])
    }),
  )

  it.effect("a page's export brings the pages it embeds and references, and no others", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* emptyFolder
        const ref = "01900000-0000-7000-8000-000000000001"
        yield* Effect.promise(async () => {
          await mkdir(join(root, "pages"))
          await writeFile(join(root, "pages", "Plan.md"), `- {{embed [[Beds]]}}\n- see ((${ref}))`)
          await writeFile(join(root, "pages", "Beds.md"), "- north to south")
          await writeFile(join(root, "pages", "Seeds.md"), `- garlic\n  id:: ${ref}`)
          await writeFile(join(root, "pages", "Elsewhere.md"), "- unrelated")
        })
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        const plan = named(yield* core.GetPages(), "Plan")
        const reached = yield* core.ExportPages({ from: [plan.id] })
        assert.deepStrictEqual(treeTitles(reached), ["Beds", "Plan", "Seeds"])
        assert.deepStrictEqual(
          reached.find((tree) => tree.page.title === "Seeds")?.path,
          "pages/Seeds.md",
        )
        assert.includeMembers(treeTitles(yield* core.ExportPages({})), [
          "Beds",
          "Elsewhere",
          "Plan",
          "Seeds",
        ])
      }),
    ),
  )

  it.effect(
    "each tab sees unresolved import warnings once per open, including after a restart",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* emptyFolder
          yield* Effect.promise(async () => {
            await mkdir(join(root, "pages"))
            await writeFile(join(root, "pages", "Garden.md"), "- beds")
            await writeFile(join(root, "pages", "garden.md"), "- same name")
            await writeFile(join(root, "pages", "notes.txt"), "plain text")
          })

          const duplicates = {
            path: "pages/garden.md",
            reason: "has the same page name as an earlier file: garden",
            copy: "Page" as const,
          }

          const unsupported = {
            path: "pages/notes.txt",
            reason: "isn't a Markdown or Org page",
            copy: "Text" as const,
          }

          const open = Effect.scoped(
            Effect.gen(function* () {
              const core = yield* coreOn(root)

              return (yield* core.OpenGraph({ graph: "og" })).skipped
            }),
          )

          yield* Effect.scoped(
            Effect.gen(function* () {
              const tabs = yield* tabsOn(root)
              const first = yield* tabs(1)
              const second = yield* tabs(2)
              assert.deepStrictEqual((yield* first.OpenGraph({ graph: "og" })).skipped, [
                duplicates,
                unsupported,
              ])
              assert.deepStrictEqual((yield* first.OpenGraph({ graph: "og" })).skipped, [])
              assert.deepStrictEqual((yield* second.OpenGraph({ graph: "og" })).skipped, [
                duplicates,
                unsupported,
              ])
            }),
          )

          assert.deepStrictEqual(yield* open, [duplicates, unsupported])
          yield* Effect.promise(async () => {
            await rm(join(root, "pages", "notes.txt"))
          })
          assert.deepStrictEqual(yield* open, [duplicates])
          yield* Effect.promise(async () => {
            await rename(join(root, "pages", "garden.md"), join(root, "pages", "Orchard.md"))
          })
          assert.deepStrictEqual(yield* open, [])
        }),
      ),
  )

  it.effect(
    "a skipped page and a text file can be recovered once without changing their sources",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* emptyFolder
          const storage = nodeStorage(root)
          const duplicate = "pages/garden.md"
          const text = "pages/plain.txt"
          const original = "title:: Garden\n- pears\n  - green"
          yield* storage.write("pages/Garden.md", new TextEncoder().encode("- apples"))
          yield* storage.write(duplicate, new TextEncoder().encode(original))
          yield* storage.write(text, new TextEncoder().encode("two\nlines"))
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "og" })

          const copy = (path: string) =>
            core.ChangeSync({ action: { _tag: "RecoverImport", path } })

          yield* copy("pages/Garden.md")
          yield* copy(duplicate)
          yield* copy(duplicate)
          yield* copy(text)
          const status = Option.getOrThrow(yield* Stream.runHead(core.WatchSync()))
          assert.deepStrictEqual([status.problem, status.skipped], [null, []])
          const pages = yield* core.GetPages()
          const tree = yield* core.GetPage({ pageId: named(pages, "Garden (recovered)").id })
          const plain = yield* core.GetPage({ pageId: named(pages, "plain (recovered)").id })
          const apple = yield* core.GetPage({ pageId: named(pages, "Garden").id })
          assert.deepStrictEqual(
            tree.blocks.map((block) => block.text),
            ["pears", "green"],
          )
          assert.strictEqual(tree.blocks[1]?.parentId, tree.blocks[0]?.id)
          assert.strictEqual(plain.blocks[0]?.text, "two\nlines")
          assert.strictEqual(apple.blocks[0]?.text, "apples")
          assert.strictEqual(new TextDecoder().decode(yield* storage.read(duplicate)), original)
          assert.strictEqual(new TextDecoder().decode(yield* storage.read(text)), "two\nlines")
        }),
      ),
  )

  it.effect(
    "an iCloud placeholder stays in the import report until the mirror picks up its page",
    () =>
      Effect.gen(function* () {
        const root = yield* emptyFolder
        const graph = "og"
        const missing = [{ path: "pages/Seeds.md", reason: "isn't downloaded from iCloud yet" }]

        const open = Effect.scoped(
          Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph })),
        )

        yield* Effect.promise(async () => {
          await mkdir(join(root, "pages"))
          await writeFile(join(root, "pages", ".Seeds.md.icloud"), "")
        })
        assert.deepStrictEqual((yield* open).skipped, missing)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            assert.deepStrictEqual((yield* core.OpenGraph({ graph })).skipped, missing)
            yield* Effect.promise(async () => {
              await writeFile(join(root, "pages", "Seeds.md"), "- coriander")
              await rm(join(root, "pages", ".Seeds.md.icloud"))
            })
            yield* core.CheckFiles()

            const pages = yield* until(core.GetPages(), (found) =>
              found.some((page) => page.title === "Seeds"),
            )

            const seeds = yield* core.GetPage({ pageId: named(pages, "Seeds").id })
            assert.deepStrictEqual(
              seeds.blocks.map((block) => block.text),
              ["coriander"],
            )
          }),
        )
        assert.deepStrictEqual((yield* open).skipped, [])
      }),
  )

  it.effect("a folder of markdown with no edit log yet is imported as it is, not replaced", () =>
    Effect.gen(function* () {
      const root = yield* emptyFolder
      yield* Effect.promise(async () => {
        await mkdir(join(root, "pages"))
        await writeFile(join(root, "pages", "Garden.md"), "- beds run north to south")
      })
      const titles = yield* welcomeOn(root, tour(1, "tour"))
      assert.deepStrictEqual(
        titles.filter((title) => !/\d{4}$/u.test(title)),
        ["Garden"],
      )
    }),
  )

  it.effect("an edit survives closing and reopening the graph", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture

        const block = yield* Effect.scoped(
          Effect.gen(function* () {
            const first = yield* coreOn(root)
            yield* first.OpenGraph({ graph: "og" })
            const pages = yield* first.GetPages()
            const tasks = yield* first.GetPage({ pageId: named(pages, "tasks").id })
            const third = tasks.blocks[2] ?? assert.fail("tasks has no third block")
            yield* first.Dispatch({
              command: { _tag: "EditText", blockId: third.id, from: 0, to: 1, insert: "We" },
            })
            yield* first.OpenGraph({ graph: "og" })

            return third
          }),
        )

        const second = yield* coreOn(root)
        yield* second.OpenGraph({ graph: "og" })
        assert.strictEqual(
          (yield* second.GetBlock({ blockId: block.id })).text,
          "We recorded a [[voice note]].",
        )
      }),
    ),
  )

  it.effect(
    "edits made while one of this device's own update files is missing merge with it once it is back",
    () =>
      Effect.gen(function* () {
        const root = yield* copyOfFixture

        const typeAt = (at: (text: string) => number, insert: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const core = yield* coreOn(root)
              yield* core.OpenGraph({ graph: "og" })
              const pages = yield* core.GetPages()
              const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })
              const third = tasks.blocks[2] ?? assert.fail("tasks has no third block")
              const offset = at(third.text)
              yield* core.Dispatch({
                command: { _tag: "EditText", blockId: third.id, from: offset, to: offset, insert },
              })
              yield* core.OpenGraph({ graph: "og" })

              return third.id
            }),
          )

        const own = join(logOf(root), "updates", "laptop")
        const away = yield* tempFolder("seqno-away-")
        yield* Effect.scoped(
          Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })),
        )
        const filesBefore = new Set(yield* Effect.promise(async () => await readdir(own)))
        yield* typeAt(() => 0, "A ")

        const firstEdit = (yield* Effect.promise(async () => await readdir(own))).filter(
          (name) => !filesBefore.has(name),
        )

        yield* Effect.promise(
          async () =>
            await Promise.all(
              firstEdit.map(async (name) => {
                await rename(join(own, name), join(away, name))
              }),
            ),
        )
        const blockId = yield* typeAt((text) => text.length, " B")
        yield* Effect.promise(
          async () =>
            await Promise.all(
              firstEdit.map(async (name) => {
                await rename(join(away, name), join(own, name))
              }),
            ),
        )

        const text = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: "og" })

            return (yield* core.GetBlock({ blockId })).text
          }),
        )

        assert.deepStrictEqual(firstEdit.length, 1)
        assert.strictEqual(text, "A I recorded a [[voice note]]. B")
      }),
  )

  it.effect(
    "a graph where two devices each made today's journal opens with one journal holding both",
    () =>
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        yield* Effect.scoped(
          Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })),
        )

        const phone = yield* Effect.scoped(
          Effect.gen(function* () {
            const graph = yield* Effect.map(
              Layer.build(
                graphLayer({ peer: PeerId.make("7"), snapshot: Option.none(), updates: [] }).pipe(
                  Layer.provide(WebCrypto),
                ),
              ),
              (context) => Context.get(context, Graph),
            )

            const [journal] = incoming(yield* Effect.provide(todaysJournal(graph), WebCrypto))

            if (journal === undefined) {
              return assert.fail("an empty graph has no journal yet")
            }

            yield* graph.load([journal])
            const block = journal.blocks[0] ?? assert.fail("a new journal has a block")
            yield* graph.dispatch({
              _tag: "EditText",
              blockId: block.id,
              from: 0,
              to: 0,
              insert: "from the phone",
            })

            return yield* graph.flush(() => Effect.void)
          }),
        )

        if (Option.isNone(phone)) {
          return assert.fail("the phone wrote nothing")
        }

        yield* Effect.promise(async () => {
          await mkdir(join(logOf(root), "updates", "phone"), { recursive: true })
          await writeFile(join(logOf(root), "updates", "phone", "7-0.loro"), phone.value.bytes)
        })
        const today = journalDayOf(yield* Clock.currentTimeMillis)

        const journals = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: "og" })
            const pages = yield* core.GetPages()
            const todays = pages.filter((page) => page.journalDay === today)

            return yield* Effect.forEach(todays, (page) =>
              Effect.map(core.GetPage({ pageId: page.id }), (tree) =>
                tree.blocks.map((block) => block.text),
              ),
            )
          }),
        )

        assert.strictEqual(journals.length, 1)
        assert.deepStrictEqual(journals[0]?.toSorted(), ["", "from the phone"])
      }),
  )

  it.effect("an empty folder opens with today's journal and nothing else", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(new Date(2026, 9, 13, 12).getTime())
      const root = yield* emptyFolder

      const titles = Effect.scoped(
        Effect.gen(function* () {
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "og" })

          return (yield* core.GetPages()).map((page) => [page.title, page.journalDay])
        }),
      )

      assert.deepStrictEqual(yield* titles, [["Oct 13th, 2026", 20_261_013]])
      assert.deepStrictEqual(yield* titles, [["Oct 13th, 2026", 20_261_013]])
    }),
  )

  it.effect(
    'under :preferred-format "Org" new pages and today\'s journal are Org, as in Logseq',
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(new Date(2026, 9, 13, 12).getTime())
        const root = yield* emptyFolder
        yield* Effect.promise(async () => {
          await mkdir(join(root, "logseq"))
          await writeFile(join(root, "logseq", "config.edn"), '{:preferred-format "Org"}')
        })

        const formats = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: "og" })
            yield* core.Dispatch({ command: { _tag: "CreatePage", title: "Org notes" } })
            yield* core.Dispatch({
              command: { _tag: "CreatePage", title: "Board", props: whiteboardProps },
            })

            return (yield* core.GetPages())
              .map((page) => [page.title, page.format ?? "markdown"])
              .toSorted(([a = ""], [b = ""]) => a.localeCompare(b))
          }),
        )

        assert.deepStrictEqual(formats, [
          ["Board", "markdown"],
          ["Oct 13th, 2026", "org"],
          ["Org notes", "org"],
        ])
      }),
  )

  it.effect(
    "a page made by hand with a journal date for a title is that day's journal, and today's once the day comes",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(new Date(2026, 9, 13, 12).getTime())
        const root = yield* emptyFolder

        const made = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root, tour(1, "first tour"))
            yield* core.OpenGraph({ graph: "og" })

            const events = yield* core.Dispatch({
              command: { _tag: "CreatePage", title: "Oct 14th, 2026" },
            })

            return events.flatMap((event) => (event._tag === "PageUpserted" ? [event.page] : []))
          }),
        )

        assert.deepStrictEqual(
          made.map(({ title, journalDay }) => ({ title, journalDay })),
          [{ title: "Oct 14th, 2026", journalDay: 20_261_014 }],
        )

        if (layout === "TreePerPage") {
          assert.deepStrictEqual(
            made.map((page) => page.id),
            ["00002026-1014-7000-8000-000000000000"],
          )
        }

        yield* TestClock.adjust("1 day")

        const todays = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root, tour(1, "first tour"))
            yield* core.OpenGraph({ graph: "og" })
            const pages = yield* core.GetPages()

            return pages.filter((page) => page.journalDay === 20_261_014).map((page) => page.id)
          }),
        )

        assert.deepStrictEqual(
          todays,
          made.map((page) => page.id),
        )
      }),
  )

  it.effect("two devices that import one folder before syncing end up with one copy of it", () =>
    Effect.gen(function* () {
      const laptopRoot = yield* copyOfFixture
      const phoneRoot = yield* copyOfFixture
      const alone = yield* pagesOn(laptopRoot, "laptop")
      yield* pagesOn(phoneRoot, "phone")
      yield* Effect.promise(async () => {
        await cp(
          join(logOf(phoneRoot), "updates", "phone"),
          join(logOf(laptopRoot), "updates", "phone"),
          {
            recursive: true,
          },
        )
      })
      const together = yield* pagesOn(laptopRoot, "laptop")
      assert.deepStrictEqual(together, alone)
      assert.strictEqual(new Set(together.titles).size, together.titles.length)
    }),
  )

  it.effect("a broken edit log cannot be replaced with a fresh import or an empty journal", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* emptyFolder
        const disk = nodeStorage(root)
        const path = "updates/phone/123-0.loro"

        if (layout === "TreePerPage") {
          yield* disk.write("edit-log/layout", new TextEncoder().encode("tree-per-page\n"))
        }

        const log = nodeStorage(logOf(root))
        yield* log.write(path, new Uint8Array([1, 2, 3]))
        yield* disk.write("pages/Plan.md", new TextEncoder().encode("- still here"))
        const core = yield* coreOn(root)
        const error = yield* Effect.flip(core.OpenGraph({ graph: "og" }))
        assert.strictEqual(error._tag, "GraphUnavailable")

        if (error._tag === "GraphUnavailable") {
          assert.include(error.reason, path)
        }

        assert.deepStrictEqual(yield* log.list("updates/laptop"), [])
        assert.deepStrictEqual(yield* log.list("seen"), [])
        assert.strictEqual(
          new TextDecoder().decode(yield* disk.read("pages/Plan.md")),
          "- still here",
        )
      }),
    ),
  )

  it.effect("save state follows each edit to disk, and a failing write shows its reason", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        const disk = nodeStorage(root)
        const full = { now: false }

        const storage: Storage["Service"] = {
          ...disk,
          write: (path, bytes) =>
            full.now
              ? Effect.fail(new StorageFailed({ path, reason: "the disk is full" }))
              : disk.write(path, bytes),
        }

        const handlers = yield* Layer.build(coreLayer(root, null, "laptop", storage))
        const core = yield* Effect.provide(RpcTest.makeClient(AllRpcs), handlers)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })
        const third = tasks.blocks[2] ?? assert.fail("tasks has no third block")

        const reach = (tag: SaveState["_tag"]) =>
          core.WatchSaveState().pipe(
            Stream.filter((state) => state._tag === tag),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          )

        const type = (insert: string) =>
          core.Dispatch({
            command: { _tag: "EditText", blockId: third.id, from: 0, to: 0, insert },
          })

        full.now = true
        yield* type("lost? ")
        assert.deepStrictEqual(yield* reach("Failed"), {
          _tag: "Failed",
          reason: "the disk is full",
        })
        full.now = false
        yield* TestClock.adjust("2 seconds")
        assert.deepStrictEqual(yield* reach("Saved"), { _tag: "Saved" })
        yield* type("kept ")
        assert.deepStrictEqual(yield* reach("Saved"), { _tag: "Saved" })

        const reopened = yield* Effect.scoped(
          Effect.gen(function* () {
            const again = yield* coreOn(root)
            yield* again.OpenGraph({ graph: "og" })

            return (yield* again.GetBlock({ blockId: third.id })).text
          }),
        )

        assert.strictEqual(reopened, "kept lost? I recorded a [[voice note]].")
      }),
    ),
  )

  it.live(
    "a reopened graph reads its saved index and re-indexes only the pages changed since",
    () =>
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        const laptop = `laptop:${root}`
        yield* Effect.scoped(
          Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })),
        )
        yield* editSavedIndex(laptop, POISON_VOICE_NOTE)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const phone = yield* coreOn(root, null, "phone")
            yield* phone.OpenGraph({ graph: "og" })
            const pages = yield* phone.GetPages()
            const headings = yield* phone.GetPage({ pageId: named(pages, "headings").id })
            const first = headings.blocks[0] ?? assert.fail("headings has no blocks")
            yield* phone.Dispatch({
              command: { _tag: "EditText", blockId: first.id, from: 0, to: 0, insert: "zephyr " },
            })
          }),
        )

        const found = yield* Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: "og" })

            const edited = yield* core.Search({ text: "zephyr" }).pipe(
              Effect.repeat({
                until: (hits) => hits.blocks.length > 0,
                schedule: Schedule.spaced("10 millis"),
              }),
            )

            const kept = yield* core.Search({ text: "poison" })

            return [edited, kept].map((hits) => hits.blocks.map((block) => block.text.slice(0, 7)))
          }),
        )

        assert.deepStrictEqual(found, [["zephyr "], ["I recor"]])
      }),
  )

  it.live("a reopened graph writes the pages its saved index still owes, and keeps the rest", () =>
    Effect.gen(function* () {
      const root = yield* copyOfFixture
      yield* Effect.scoped(Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })))
      yield* editSavedIndex(`laptop:${root}`, `${POISON_VOICE_NOTE}${HEADINGS_NOT_WRITTEN}`)

      const found = yield* Effect.scoped(
        Effect.gen(function* () {
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "og" })

          const written = yield* core.Search({ text: "List H3" }).pipe(
            Effect.repeat({
              until: (hits) => hits.blocks.length > 0,
              schedule: Schedule.spaced("10 millis"),
            }),
          )

          const kept = yield* core.Search({ text: "poison" })

          return [written, kept].map((hits) => hits.blocks.map((block) => block.text))
        }),
      )

      assert.deepStrictEqual(found, [["### List H3"], ["I recorded a [[voice note]]."]])
    }),
  )

  it.live("a saved index from another edit log is dropped and filled again", () =>
    Effect.gen(function* () {
      const root = yield* copyOfFixture
      const laptop = `laptop:${root}`
      yield* Effect.scoped(Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })))
      yield* editSavedIndex(
        laptop,
        `${POISON_VOICE_NOTE}
UPDATE meta SET value = '{"version":{"999":1},"pageMs":0}' WHERE key = 'stamp';`,
      )

      const found = yield* Effect.scoped(
        Effect.gen(function* () {
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "og" })

          const refilled = yield* core.Search({ text: "voice" }).pipe(
            Effect.repeat({
              until: (hits) => hits.blocks.length > 0,
              schedule: Schedule.spaced("10 millis"),
            }),
          )

          const poisoned = yield* core.Search({ text: "poison" })

          return [refilled, poisoned].map((hits) => hits.blocks.map((block) => block.text))
        }),
      )

      assert.deepStrictEqual(found, [["I recorded a [[voice note]]."], []])
    }),
  )

  it.effect("search and live queries read the index", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const found = yield* core.Search({ text: "voice" })
        assert.deepStrictEqual(
          found.blocks.map((block) => block.text),
          ["I recorded a [[voice note]]."],
        )

        const results = yield* core
          .WatchQuery({ query: "{{query (task NOW DOING)}}" })
          .pipe(Stream.take(1), Stream.runCollect)

        assert.deepStrictEqual(
          results.map((result) =>
            result._tag === "BlockRows" ? result.blocks.map((block) => block.text) : [],
          ),
          [["NOW now item", "DOING doing item"]],
        )
      }),
    ),
  )

  it.effect("a Logseq advanced query runs through its translation", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })

        const query = [
          "#+BEGIN_QUERY",
          "{:query [:find (pull ?p [*]) :where [?p :block/journal-day ?d]",
          "  [(>= ?d 20250301)] [(<= ?d 20250331)]]}",
          "#+END_QUERY",
        ].join("\n")

        const results = yield* core.WatchQuery({ query }).pipe(Stream.take(1), Stream.runCollect)
        assert.deepStrictEqual(
          results.map((result) =>
            result._tag === "PageRows" ? result.pages.map((page) => page.title) : [],
          ),
          [["Mar 9th, 2025"]],
        )
      }),
    ),
  )

  it.effect("blocks moved while a reopened graph fills its index end up in the index", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        yield* Effect.scoped(
          Effect.flatMap(coreOn(root), (core) => core.OpenGraph({ graph: "og" })),
        )
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()

        const [target, ...others] = yield* Effect.forEach(pages, (page) =>
          core.GetPage({ pageId: page.id }),
        )

        const anchor = target?.blocks[0] ?? assert.fail("the first page has no blocks")
        const moved = others.toReversed().flatMap((tree) => tree.blocks.slice(0, 1))
        yield* Effect.forEach(
          moved,
          (block) =>
            core.Dispatch({
              command: {
                _tag: "MoveBlocks",
                blockIds: [block.id],
                parentId: null,
                after: anchor.id,
              },
            }),
          { discard: true },
        )

        const onTarget = yield* core
          .WatchQuery({ query: `{{query (page "${target?.page.name}")}}` })
          .pipe(
            Stream.map((result) =>
              result._tag === "BlockRows" ? result.blocks.map((block) => block.id) : [],
            ),
            Stream.filter((ids) => moved.every((block) => ids.includes(block.id))),
            Stream.take(1),
            Stream.runCollect,
          )

        assert.strictEqual(onTarget.length, 1)
      }),
    ),
  )

  it.live("WatchChanges tells each tab which edits it made itself", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const tab = yield* tabsOn(yield* copyOfFixture)
        const first = yield* tab(0)
        const second = yield* tab(1)
        yield* first.OpenGraph({ graph: "og-changes" })
        yield* second.OpenGraph({ graph: "og-changes" })
        const pages = yield* first.GetPages()
        const tasks = yield* first.GetPage({ pageId: named(pages, "tasks").id })
        const block = tasks.blocks[0] ?? assert.fail("tasks has no first block")

        const watch = (core: typeof first) =>
          core.WatchChanges().pipe(
            Stream.take(2),
            Stream.map(({ events, madeIn }) => [
              madeIn,
              events.map((event) => (event._tag === "BlockUpserted" ? event.block.text : "")),
            ]),
            Stream.runCollect,
            Effect.forkChild,
          )

        const firstSees = yield* watch(first)
        const secondSees = yield* watch(second)
        yield* Effect.sleep("100 millis")
        yield* first.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 0, to: 0, insert: "Now " },
        })
        yield* second.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 0, to: 0, insert: "And " },
        })
        assert.deepStrictEqual(yield* Fiber.join(firstSees), [
          ["thisTab", [`Now ${block.text}`]],
          ["otherTab", [`And Now ${block.text}`]],
        ])
        assert.deepStrictEqual(yield* Fiber.join(secondSees), [
          ["otherTab", [`Now ${block.text}`]],
          ["thisTab", [`And Now ${block.text}`]],
        ])
      }),
    ),
  )

  it.effect("linked references follow edits, grouped by page with journals first", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const alpha = named(pages, "project/Alpha")
        const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })
        const first = yield* Latch.make(false)

        const updates = yield* core.WatchReferences({ pageId: alpha.id }).pipe(
          Stream.tap(() => first.open),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkChild,
        )

        yield* first.await
        const block = tasks.blocks[0] ?? assert.fail("tasks has no first block")
        yield* core.Dispatch({
          command: {
            _tag: "EditText",
            blockId: block.id,
            from: block.text.length,
            to: block.text.length,
            insert: " for [[project/Alpha]]",
          },
        })

        const texts = yield* Effect.forEach(yield* Fiber.join(updates), (references) =>
          Effect.forEach(references, (reference) =>
            Effect.map(core.GetBlock({ blockId: reference.blockId }), (found) => [
              named(pages, "Mar 9th, 2025").id === reference.pageId ? "journal" : "page",
              found.text,
            ]),
          ),
        )

        assert.deepStrictEqual(texts, [
          [
            ["journal", "journal links to [[project/Alpha]] and [[Alpha Project]]"],
            ["journal", "journal uses a namespaced tag #project/Alpha"],
            ["page", "{{query (and [[project/Alpha]] (task NOW LATER))}}"],
          ],
          [
            ["journal", "journal links to [[project/Alpha]] and [[Alpha Project]]"],
            ["journal", "journal uses a namespaced tag #project/Alpha"],
            ["page", "{{query (and [[project/Alpha]] (task NOW LATER))}}"],
            ["page", "TODO for [[project/Alpha]]"],
          ],
        ])
      }),
    ),
  )

  it.effect("unlinked references find the name or an alias written as plain text", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const alpha = named(pages, "project/Alpha")
        yield* core.Dispatch({
          command: {
            _tag: "InsertBlock",
            pageId: named(pages, "tasks").id,
            parentId: null,
            text: "ask about the Alpha Project budget",
          },
        })

        const unlinked = yield* core
          .WatchUnlinkedReferences({ pageId: alpha.id })
          .pipe(Stream.take(1), Stream.runCollect)

        const texts = yield* Effect.forEach(unlinked.flat(), (reference) =>
          Effect.map(core.GetBlock({ blockId: reference.blockId }), (found) => found.text),
        )

        assert.deepStrictEqual(texts, ["ask about the Alpha Project budget"])
      }),
    ),
  )

  it.effect("page stats count backlinks per page, and ancestors walk up the tree", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const stats = yield* core.WatchPageStats().pipe(Stream.take(1), Stream.runCollect)

        const backlinks = new Map(
          stats.flat().map((stat) => [stat.pageId, stat.backlinks] as const),
        )

        assert.strictEqual(backlinks.get(named(pages, "project/Alpha").id), 3)
        assert.strictEqual(backlinks.get(named(pages, "project/Beta").id), 1)
        assert.strictEqual(backlinks.get(named(pages, "tasks").id), 0)
        const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })

        const child =
          tasks.blocks.find((block) => block.parentId !== null) ?? assert.fail("no nested block")

        assert.deepStrictEqual(
          (yield* core.Ancestors({ blockIds: [child.id] })).map((block) => block.text),
          ["I recorded a [[voice note]]."],
        )
      }),
    ),
  )

  it.effect(
    "config.edn's comma-separated properties link each value, and a changed config.edn rebuilds the saved index",
    () =>
      Effect.gen(function* () {
        const root = yield* tempFolder("seqno-config-")

        const config = (edn: string) =>
          Effect.promise(async () => {
            await writeFile(join(root, "logseq", "config.edn"), edn)
          })

        yield* Effect.promise(async () => {
          await mkdir(join(root, "pages"), { recursive: true })
          await mkdir(join(root, "logseq"), { recursive: true })
          await writeFile(
            join(root, "pages", "books.md"),
            "- Dune\n  genre:: fiction, [[Space Opera]]\n  other:: a, b",
          )
        })
        yield* config("{:property/separated-by-commas #{:genre}}")

        const referenced = Effect.scoped(
          Effect.gen(function* () {
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: "og" })
            const pages = yield* core.WatchReferencedPages().pipe(Stream.take(1), Stream.runCollect)

            return pages.flat().map((page) => page.name)
          }),
        )

        assert.deepStrictEqual(yield* referenced, ["fiction", "space opera"])
        yield* config("{}")
        assert.deepStrictEqual(yield* referenced, ["space opera"])
      }),
  )

  it.effect("names that are only referenced come back as pages, titled as written", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })

        const referenced = yield* core
          .WatchReferencedPages()
          .pipe(Stream.take(1), Stream.runCollect)

        assert.deepStrictEqual(
          referenced.flat().map((page) => [page.name, page.title, page.backlinks]),
          [
            ["hashtag-not-heading", "hashtag-not-heading", 1],
            ["multi word tag", "multi word tag", 1],
            ["page ref", "page ref", 1],
            ["tag", "tag", 1],
            ["voice note", "voice note", 1],
          ],
        )
      }),
    ),
  )

  it.live("a page watch wakes for its own page only, and for blocks moved away from it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const pages = yield* core.GetPages()
        const tasks = named(pages, "tasks").id
        const headings = named(pages, "headings").id

        const watched = yield* Stream.toQueue(core.WatchPage({ pageId: tasks }), {
          capacity: "unbounded",
        })

        const first = (yield* Queue.take(watched)).blocks[0] ?? assert.fail("tasks is empty")

        const elsewhere =
          (yield* core.GetPage({ pageId: headings })).blocks[0] ?? assert.fail("headings is empty")

        yield* core.Dispatch({
          command: { _tag: "EditText", blockId: elsewhere.id, from: 0, to: 0, insert: "x" },
        })
        yield* Effect.sleep("20 millis")
        assert.strictEqual(yield* Queue.size(watched), 0)
        yield* core.Dispatch({
          command: { _tag: "EditText", blockId: first.id, from: 0, to: 0, insert: "x" },
        })
        assert.strictEqual((yield* Queue.take(watched)).blocks[0]?.text, `x${first.text}`)
        yield* core.Dispatch({
          command: { _tag: "MoveBlocks", blockIds: [first.id], parentId: elsewhere.id },
        })
        assert.isFalse((yield* Queue.take(watched)).blocks.some((block) => block.id === first.id))
      }),
    ),
  )

  it.live("a page watch stays open while undo removes its page, and redo brings it back", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })
        const created = yield* core.Dispatch({ command: { _tag: "CreatePage", title: "Probe" } })

        const pageId =
          created.flatMap((event) => (event._tag === "PageUpserted" ? [event.page.id] : []))[0] ??
          assert.fail("no page was created")

        const watched = yield* Stream.toQueue(core.WatchPage({ pageId }), {
          capacity: "unbounded",
        })

        assert.strictEqual((yield* Queue.take(watched)).page.title, "Probe")
        yield* core.Dispatch({ command: { _tag: "Undo" } })
        yield* core.Dispatch({ command: { _tag: "Redo" } })
        assert.strictEqual((yield* Queue.take(watched)).page.title, "Probe")
      }),
    ),
  )

  it.effect("merging a referenced block points its references at the block it merged into", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })

        const pageId =
          (yield* core.Dispatch({ command: { _tag: "CreatePage", title: "Merges" } })).flatMap(
            (event) => (event._tag === "PageUpserted" ? [event.page.id] : []),
          )[0] ?? assert.fail("no page")

        const insert = (text: string) =>
          Effect.map(
            core.Dispatch({ command: { _tag: "InsertBlock", pageId, parentId: null, text } }),
            (events) =>
              events.flatMap((event) =>
                event._tag === "BlockUpserted" ? [event.block.id] : [],
              )[0] ?? assert.fail(`no block ${text}`),
          )

        const citing = yield* insert("cite")
        const second = yield* insert("second")
        const first = yield* insert("first")
        yield* core.Dispatch({
          command: {
            _tag: "EditText",
            blockId: citing,
            from: 4,
            to: 4,
            insert: ` ((${second})) twice ((${second.toUpperCase()}))`,
          },
        })
        yield* core.Dispatch({
          command: {
            _tag: "SetProperty",
            target: { _tag: "BlockTarget", blockId: citing },
            key: "source",
            value: `((${second}))`,
          },
        })
        yield* core.Dispatch({ command: { _tag: "MergeWithPrevious", blockId: second } })
        const cited = yield* core.GetBlock({ blockId: citing })
        assert.deepStrictEqual(
          [cited.text, cited.props["source"], (yield* core.GetBlock({ blockId: first })).text],
          [`cite ((${first})) twice ((${first}))`, `((${first}))`, "firstsecond"],
        )
        yield* core.Dispatch({ command: { _tag: "Undo" } })
        const restored = yield* core.GetBlock({ blockId: citing })
        assert.deepStrictEqual(
          [restored.text, restored.props["source"]],
          [`cite ((${second})) twice ((${second.toUpperCase()}))`, `((${second}))`],
        )
      }),
    ),
  )

  it.effect("renaming a page rewrites the references to it in one undo step", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const core = yield* coreOn(yield* copyOfFixture)
        yield* core.OpenGraph({ graph: "og" })

        const created = (title: string) =>
          Effect.map(
            core.Dispatch({ command: { _tag: "CreatePage", title } }),
            (events) =>
              events.flatMap((event) =>
                event._tag === "PageUpserted" ? [event.page.id] : [],
              )[0] ?? assert.fail(`no page ${title}`),
          )

        const garden = yield* created("Garden Plan")
        const notes = yield* created("Notes")
        yield* core.Dispatch({
          command: {
            _tag: "InsertBlock",
            pageId: notes,
            parentId: null,
            text: "see [[Garden Plan]] and #[[garden plan]]",
          },
        })
        yield* core.Dispatch({
          command: {
            _tag: "SetProperty",
            target: { _tag: "PageTarget", pageId: notes },
            key: "tags",
            value: "Garden Plan, compost",
          },
        })
        yield* core.Dispatch({
          command: { _tag: "RenamePage", pageId: garden, title: "Garden Plan X" },
        })
        const renamed = yield* core.GetPage({ pageId: notes })
        assert.deepStrictEqual(
          [renamed.page.props["tags"], ...renamed.blocks.map((block) => block.text)],
          ["Garden Plan X, compost", "see [[Garden Plan X]] and #[[Garden Plan X]]"],
        )
        yield* core.Dispatch({ command: { _tag: "Undo" } })
        const restored = yield* core.GetPage({ pageId: notes })
        assert.deepStrictEqual(
          [restored.page.props["tags"], ...restored.blocks.map((block) => block.text)],
          ["Garden Plan, compost", "see [[Garden Plan]] and #[[garden plan]]"],
        )
        assert.strictEqual((yield* core.GetPage({ pageId: garden })).page.title, "Garden Plan")
      }),
    ),
  )

  it.live("a page reports the edits it includes for each tab even when the text is unchanged", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const tab = yield* tabsOn(yield* copyOfFixture)
        const first = yield* tab(0)
        const second = yield* tab(1)
        yield* first.OpenGraph({ graph: "og-shared" })
        yield* second.OpenGraph({ graph: "og-shared" })
        const pageId = named(yield* first.GetPages(), "tasks").id
        const mine = yield* Stream.toQueue(first.WatchPage({ pageId }), { capacity: "unbounded" })

        const theirs = yield* Stream.toQueue(second.WatchPage({ pageId }), {
          capacity: "unbounded",
        })

        const before = yield* Queue.take(mine)
        yield* Queue.take(theirs)
        const blockId = before.blocks[0]?.id ?? assert.fail("no task")

        yield* first.DispatchAll({
          commands: [{ _tag: "EditText", blockId, from: 0, to: 0, insert: "!" }],
          edit: { pageId, id: 5 },
        })
        assert.strictEqual((yield* Queue.take(mine)).through, 5)
        assert.isUndefined((yield* Queue.take(theirs)).through)

        yield* second.DispatchAll({
          commands: [{ _tag: "EditText", blockId, from: 0, to: 1, insert: "" }],
          edit: { pageId, id: 12 },
        })
        const restored = yield* Queue.take(mine)
        assert.strictEqual(restored.through, 5)
        assert.deepStrictEqual(restored.blocks, before.blocks)
        assert.strictEqual((yield* Queue.take(theirs)).through, 12)

        yield* first.DispatchAll({ commands: [], edit: { pageId, id: 6 } })
        const unchanged = yield* Queue.take(mine)
        assert.strictEqual(unchanged.through, 6)
        assert.deepStrictEqual(unchanged.blocks, before.blocks)
      }),
    ),
  )

  it.live("two tabs share one graph: what one types, the other sees at once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const tab = yield* tabsOn(yield* copyOfFixture)
        const first = yield* tab(0)
        const second = yield* tab(1)
        yield* first.OpenGraph({ graph: "og-shared" })
        const pages = yield* first.GetPages()
        yield* second.OpenGraph({ graph: "og-shared" })
        const tasks = named(pages, "tasks").id
        const block = (yield* first.GetPage({ pageId: tasks })).blocks[2] ?? assert.fail("no block")
        const watching = yield* Latch.make(false)

        const seen = yield* second.WatchPage({ pageId: tasks }).pipe(
          Stream.tap(() => watching.open),
          Stream.map((tree) => tree.blocks[2]?.text),
          Stream.takeUntil((text) => text === "We recorded a [[voice note]] today."),
          Stream.runCollect,
          Effect.forkChild,
        )

        yield* watching.await
        yield* first.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 0, to: 1, insert: "We" },
        })
        yield* second.Dispatch({
          command: {
            _tag: "EditText",
            blockId: block.id,
            from: 28,
            to: 29,
            insert: " today.",
          },
        })
        assert.deepStrictEqual(yield* Fiber.join(seen), [
          "I recorded a [[voice note]].",
          "We recorded a [[voice note]].",
          "We recorded a [[voice note]] today.",
        ])
        assert.strictEqual(
          (yield* first.GetBlock({ blockId: block.id })).text,
          "We recorded a [[voice note]] today.",
        )
      }),
    ),
  )

  it.live("each tab undoes only its own edits", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const tab = yield* tabsOn(yield* copyOfFixture)
        const first = yield* tab(0)
        const second = yield* tab(1)
        yield* first.OpenGraph({ graph: "og-undo" })
        const pages = yield* first.GetPages()
        yield* second.OpenGraph({ graph: "og-undo" })
        const tasks = named(pages, "tasks").id
        const block = (yield* first.GetPage({ pageId: tasks })).blocks[2] ?? assert.fail("no block")

        const type = (core: typeof first, from: number, insert: string) =>
          core.Dispatch({
            command: { _tag: "EditText", blockId: block.id, from, to: from, insert },
          })

        const current = Effect.map(first.GetBlock({ blockId: block.id }), (found) => found.text)
        yield* type(first, 0, "A ")
        yield* type(second, 2, "B ")
        assert.strictEqual(yield* current, "A B I recorded a [[voice note]].")
        yield* first.Dispatch({ command: { _tag: "Undo" } })
        assert.strictEqual(yield* current, "B I recorded a [[voice note]].")
        yield* first.Dispatch({ command: { _tag: "Undo" } })
        assert.strictEqual(yield* current, "B I recorded a [[voice note]].")
        yield* first.Dispatch({ command: { _tag: "Redo" } })
        assert.strictEqual(yield* current, "A B I recorded a [[voice note]].")
        yield* second.Dispatch({ command: { _tag: "Undo" } })
        assert.strictEqual(yield* current, "A I recorded a [[voice note]].")
      }),
    ),
  )

  it.live("closing one tab leaves the graph to the other, and the last one saves it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        const tab = yield* tabsOn(root)
        const first = yield* tab(0)
        const second = yield* tab(1)
        const closeFirst = yield* holdLock(tabLock("first"))
        const closeSecond = yield* holdLock(tabLock("second"))

        const firstAttached = yield* Effect.forkChild(
          Stream.runDrain(first.Attach({ tab: "first" })),
        )

        const secondAttached = yield* Effect.forkChild(
          Stream.runDrain(second.Attach({ tab: "second" })),
        )

        yield* first.OpenGraph({ graph: "og-closing" })
        const pages = yield* first.GetPages()
        yield* second.OpenGraph({ graph: "og-closing" })
        const tasks = yield* first.GetPage({ pageId: named(pages, "tasks").id })
        const block = tasks.blocks[2] ?? assert.fail("tasks has no third block")
        yield* first.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 0, to: 1, insert: "We" },
        })
        yield* closeFirst
        yield* Fiber.join(firstAttached)
        yield* second.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 28, to: 29, insert: " today." },
        })
        assert.strictEqual(
          (yield* second.GetBlock({ blockId: block.id })).text,
          "We recorded a [[voice note]] today.",
        )
        assert.include(yield* heldLocks, "seqno/graph/og-closing")
        yield* closeSecond
        yield* Fiber.join(secondAttached)
        yield* Effect.scoped(holdLock("seqno/graph/og-closing"))

        const reopened = yield* coreOn(root)
        yield* reopened.OpenGraph({ graph: "og-closing" })
        assert.strictEqual(
          (yield* reopened.GetBlock({ blockId: block.id })).text,
          "We recorded a [[voice note]] today.",
        )
      }),
    ),
  )

  it.live(
    "a reloaded tab reopens its graph in the same worker once the closing session saved it",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* copyOfFixture
          const disk = nodeStorage(root)
          const held = { writes: false }
          const written = yield* Latch.make(false)

          const storage: Storage["Service"] = {
            ...disk,
            write: (path, bytes) =>
              held.writes
                ? Effect.andThen(written.await, disk.write(path, bytes))
                : disk.write(path, bytes),
          }

          const tab = yield* tabsOn(root, storage)
          const closing = yield* tab(0)
          const reopening = yield* tab(1)
          const close = yield* holdLock(tabLock("closing"))

          const attached = yield* Effect.forkChild(
            Stream.runDrain(closing.Attach({ tab: "closing" })),
          )

          yield* closing.OpenGraph({ graph: "og-reopened" })
          const pages = yield* closing.GetPages()
          const tasks = yield* closing.GetPage({ pageId: named(pages, "tasks").id })
          const block = tasks.blocks[2] ?? assert.fail("tasks has no third block")
          held.writes = true
          yield* closing.Dispatch({
            command: { _tag: "EditText", blockId: block.id, from: 0, to: 1, insert: "We" },
          })
          yield* close
          yield* Fiber.join(attached)
          const reopened = yield* Effect.forkChild(reopening.OpenGraph({ graph: "og-reopened" }))
          assert.isTrue(Option.isNone(yield* Fiber.await(reopened).pipe(Effect.timeoutOption(50))))
          held.writes = false
          yield* written.open
          assert.strictEqual((yield* Fiber.join(reopened)).graph, "og-reopened")
          assert.strictEqual(
            (yield* reopening.GetBlock({ blockId: block.id })).text,
            "We recorded a [[voice note]].",
          )
        }),
      ),
  )

  it.live(
    "a reloaded tab waits for the session its worker is still closing, even when the graph looks held by an older seqno",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* copyOfFixture
          const disk = nodeStorage(root)
          const held = { writes: false }
          const written = yield* Latch.make(false)

          const storage: Storage["Service"] = {
            ...disk,
            write: (path, bytes) =>
              held.writes
                ? Effect.andThen(written.await, disk.write(path, bytes))
                : disk.write(path, bytes),
          }

          const handoverTooLate = Layer.effect(
            GraphLocks,
            Effect.map(Effect.service(GraphLocks), (locks) =>
              GraphLocks.of({
                ...locks,
                hold: (graph, wait) =>
                  Effect.flatMap(heldLocks, (names) =>
                    !wait && names.includes(`seqno/graph/${graph}`)
                      ? Effect.succeedNone
                      : locks.hold(graph, wait),
                  ),
              }),
            ),
          ).pipe(Layer.provide(layerWebLocks))

          const tab = yield* tabsOn(root, storage, handoverTooLate)
          const closing = yield* tab(0)
          const reopening = yield* tab(1)
          const close = yield* holdLock(tabLock("closing-late"))

          const attached = yield* Effect.forkChild(
            Stream.runDrain(closing.Attach({ tab: "closing-late" })),
          )

          yield* closing.OpenGraph({ graph: "og-late" })
          const pages = yield* closing.GetPages()
          const tasks = yield* closing.GetPage({ pageId: named(pages, "tasks").id })
          const block = tasks.blocks[2] ?? assert.fail("tasks has no third block")
          held.writes = true
          yield* closing.Dispatch({
            command: { _tag: "EditText", blockId: block.id, from: 0, to: 1, insert: "We" },
          })
          yield* close
          yield* Fiber.join(attached)
          const reopened = yield* Effect.forkChild(reopening.OpenGraph({ graph: "og-late" }))
          assert.isTrue(Option.isNone(yield* Fiber.await(reopened).pipe(Effect.timeoutOption(50))))
          held.writes = false
          yield* written.open
          assert.strictEqual((yield* Fiber.join(reopened)).graph, "og-late")
          assert.strictEqual(
            (yield* reopening.GetBlock({ blockId: block.id })).text,
            "We recorded a [[voice note]].",
          )
        }),
      ),
  )

  it.live("a core of another version takes the graph over once the first one saved it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        const older = yield* tabsOn(root)
        const tab = yield* older(0)
        yield* holdLock(tabLock("older"))

        const moves = yield* tab
          .Attach({ tab: "older" })
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)

        yield* tab.OpenGraph({ graph: "og-moved" })
        const pages = yield* tab.GetPages()
        const tasks = yield* tab.GetPage({ pageId: named(pages, "tasks").id })
        const block = tasks.blocks[2] ?? assert.fail("tasks has no third block")
        yield* tab.Dispatch({
          command: { _tag: "EditText", blockId: block.id, from: 0, to: 1, insert: "We" },
        })

        const newer = yield* coreOn(root)
        yield* newer.OpenGraph({ graph: "og-moved" })
        assert.strictEqual(
          (yield* newer.GetBlock({ blockId: block.id })).text,
          "We recorded a [[voice note]].",
        )
        assert.deepStrictEqual(yield* Fiber.join(moves), [{ graph: "og-moved" }])
        assert.strictEqual((yield* Effect.flip(tab.GetPages()))._tag, "GraphNotOpen")
      }),
    ),
  )

  it.live("a graph an older seqno holds waits until that tab lets go", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const letGo = yield* holdLock("seqno/graph/og-locked")
        const core = yield* coreOn(yield* copyOfFixture)
        const refused = yield* Effect.flip(core.OpenGraph({ graph: "og-locked" }))
        assert.strictEqual(refused._tag, "GraphLocked")
        const waiting = yield* Effect.forkChild(core.OpenGraph({ graph: "og-locked", wait: true }))
        assert.isTrue(Option.isNone(yield* Fiber.await(waiting).pipe(Effect.timeoutOption(50))))
        yield* letGo
        assert.strictEqual((yield* Fiber.join(waiting)).graph, "og-locked")
      }),
    ),
  )
})

const filesIn = (dir: string) =>
  Effect.promise(async () =>
    (await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isFile())
      .map((entry) =>
        relative(dir, join(entry.parentPath, entry.name)).replace(/[0-9a-f]{32}/u, "<hash>"),
      )
      .toSorted(),
  )

const welcomeAs = (root: string, placeLayout: Layout, edit = "") =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* coreOn(root, tour(1, "first tour"), "laptop", placeLayout)
      yield* core.OpenGraph({ graph: "demo" })
      const pages = yield* core.GetPages()
      const welcome = yield* core.GetPage({ pageId: named(pages, "Welcome").id })
      const first = welcome.blocks[0] ?? assert.fail("Welcome has no block")

      if (edit !== "") {
        yield* core.Dispatch({
          command: { _tag: "EditText", blockId: first.id, from: 0, to: 0, insert: edit },
        })
      }

      yield* core.OpenGraph({ graph: "demo" })
      const today = journalDayOf(yield* Clock.currentTimeMillis)

      return {
        welcome: (yield* core.GetBlock({ blockId: first.id })).text,
        today: pages.filter((page) => page.journalDay === today).map((page) => page.id),
        day: today,
      }
    }),
  )

describe.runIf(layout === "TreePerPage")("graphs kept in the browser, a tree per page", () => {
  it.effect("a new one saves a tree per page under edit-log, with today's journal on its day", () =>
    Effect.gen(function* () {
      const root = yield* emptyFolder
      const opened = yield* welcomeAs(root, "TreePerPage", "my ")
      assert.deepStrictEqual(opened.today, [journalPageId(opened.day)])
      assert.strictEqual(opened.welcome, "my first tour")
      assert.deepStrictEqual(
        (yield* filesIn(root)).filter((path) => !path.startsWith("edit-log/updates/")),
        ["edit-log/layout", "edit-log/seen/laptop.json", "pages/Welcome.md", "starter-version"],
      )
      assert.strictEqual((yield* welcomeAs(root, "TreePerPage")).welcome, "my first tour")
    }),
  )

  it.effect(
    "one saved as one tree converts on open, keeps its edits and loses its one-tree files",
    () =>
      Effect.gen(function* () {
        const root = yield* emptyFolder
        const before = yield* welcomeAs(root, "OneTree", "my ")
        assert.strictEqual(before.today.length, 1)
        assert.notStrictEqual(before.today[0], journalPageId(before.day))
        assert.isAbove((yield* filesIn(join(root, "updates"))).length, 0)
        const after = yield* welcomeAs(root, "TreePerPage")
        assert.deepStrictEqual(after, { ...before, today: [journalPageId(before.day)] })
        const converted = yield* filesIn(root)
        assert.deepStrictEqual(
          converted.filter((path) => !path.startsWith("edit-log/updates/")),
          [
            "edit-log/layout",
            "edit-log/seen/laptop.json",
            "edit-log/snapshots/<hash>.loro",
            "pages/Welcome.md",
            "starter-version",
          ],
        )
        assert.deepStrictEqual(yield* welcomeAs(root, "TreePerPage"), after)
        assert.deepStrictEqual(
          (yield* filesIn(root)).filter((path) => path.startsWith("edit-log/snapshots/")),
          ["edit-log/snapshots/<hash>.loro"],
        )
      }),
  )

  it.effect("a conversion cut off before it was checked starts over from the one-tree files", () =>
    Effect.gen(function* () {
      const root = yield* emptyFolder
      const before = yield* welcomeAs(root, "OneTree", "my ")
      yield* Effect.promise(async () => {
        await mkdir(join(root, "edit-log", "snapshots"), { recursive: true })
        await writeFile(
          join(root, "edit-log", "snapshots", "0123456789abcdef0123456789abcdef.loro"),
          "half a snapshot",
        )
      })
      assert.strictEqual((yield* welcomeAs(root, "TreePerPage")).welcome, before.welcome)
      assert.deepStrictEqual(
        (yield* filesIn(root)).filter((path) => path.startsWith("edit-log/snapshots/")),
        ["edit-log/snapshots/<hash>.loro"],
      )
    }),
  )

  it.effect("a folder this version keeps as one tree won't open once it is a tree per page", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOfFixture
        yield* Effect.scoped(
          Effect.flatMap(coreOn(root, null, "laptop", "TreePerPage"), (core) =>
            core.OpenGraph({ graph: "og" }),
          ),
        )
        const core = yield* coreOn(root, null, "laptop", "OneTree")
        const refused = yield* Effect.flip(core.OpenGraph({ graph: "og" }))
        assert.deepStrictEqual(
          [refused._tag, "reason" in refused ? refused.reason : ""],
          [
            "GraphUnavailable",
            "a newer version of seqno changed how this graph is saved; reload to update",
          ],
        )
        assert.deepStrictEqual(yield* filesIn(join(root, "updates")), [])
      }),
    ),
  )
})
