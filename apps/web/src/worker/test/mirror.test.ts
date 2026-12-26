import { cp, mkdir, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { assert, describe, it } from "@effect/vitest"
import { Clock, Context, Effect, Exit, Latch, Layer, Option, Schedule, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { RpcTest } from "effect/rpc"
import { TestClock } from "effect/testing"
import { DeviceId } from "@seqno/domain"
import { Graph, PeerId, vaultReplica } from "@seqno/graph"
import { layerNode } from "@seqno/index/node"
import { AssetRpcs, CoreRpcs, PageRpcs } from "@seqno/rpc"
import { Vault, layer as vaultLayer } from "@seqno/vault"
import type { Storage } from "@seqno/vault"
import { layerNode as nodeVault, nodeStorage } from "@seqno/vault/node"
import { RealCore } from "../core.ts"
import { layerGitDeviceMemory } from "../git.ts"
import { layerWebLocks } from "../lock.ts"
import type { Layout } from "../layout.ts"
import { memoryMirrorStore } from "../mirror-store.ts"
import type { MirrorStore } from "../mirror-store.ts"
import { demoGraph } from "../demo.ts"
import { journalDayOf } from "../journal.ts"
import { Device, GraphPlaces } from "../place.ts"
import type { Starter } from "../place.ts"
import { until } from "./clock.ts"

const graphs = fileURLToPath(new URL("../../../../../fixtures/graphs/", import.meta.url))

const layout: Layout = "OneTree"

const WebCrypto = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make((size) => globalThis.crypto.getRandomValues(new Uint8Array(size))),
)

const fileOf = (storage: Storage["Service"], root: string) => (path: string) =>
  Effect.flatMap(storage.read(path), (bytes) =>
    Effect.map(
      Effect.option(Effect.promise(async () => await stat(join(root, ...path.split("/"))))),
      (info) =>
        new File([new Uint8Array(bytes)], path.split("/").at(-1) ?? path, {
          lastModified: Option.match(info, { onNone: () => 0, onSome: (found) => found.mtimeMs }),
        }),
    ),
  )

const stores = new Map<string, MirrorStore>()

const storeOf = (key: string) => {
  const found = stores.get(key) ?? memoryMirrorStore()
  stores.set(key, found)

  return found
}

const AllRpcs = CoreRpcs.merge(PageRpcs, AssetRpcs)

const coreOn = (
  root: string,
  device = "laptop",
  storage = nodeStorage(root),
  starter: Starter | null = null,
  synced = true,
) =>
  Effect.gen(function* () {
    const handlers = yield* Layer.build(
      RealCore.pipe(
        Layer.provide(
          Layer.succeed(GraphPlaces, {
            open: () =>
              Effect.succeed({
                storage,
                file: fileOf(storage, root),
                layout,
                synced,
                sqlite: layerNode(),
                indexFile: { read: Effect.succeedNone, write: () => Effect.void },
                mirrorStore: storeOf(`${device}:${root}`),
                changed: Stream.empty,
                starter,
              }),
            forget: () => Effect.void,
          }),
        ),
        Layer.provide(Layer.succeed(Device, { device: DeviceId.make(device), formerPeers: [] })),
        Layer.provide(layerGitDeviceMemory),
        Layer.provide(layerWebLocks),
        Layer.provide(WebCrypto),
      ),
    )

    return yield* Effect.provide(RpcTest.makeClient(AllRpcs), handlers)
  })

const openAndSync = (root: string, name: string) =>
  Effect.gen(function* () {
    const core = yield* coreOn(root, name)
    yield* core.OpenGraph({ graph: name })
    yield* core.ChangeSync({ action: { _tag: "RetrySync" } })

    return core
  })

const tempFolder = Effect.acquireRelease(
  Effect.promise(async () => await mkdtemp(join(tmpdir(), "seqno-mirror-"))),
  (root) =>
    Effect.promise(async () => {
      await rm(root, { recursive: true, force: true })
    }),
)

const copyOf = (name: string) =>
  Effect.tap(tempFolder, (root) =>
    Effect.promise(async () => {
      await cp(join(graphs, name), root, { recursive: true })
    }),
  )

const missingOnly = (error: Error) => {
  if (!("code" in error) || error.code !== "ENOENT") {
    throw error
  }

  return null
}

const pageFile = async (
  root: string,
  path: string,
): Promise<ReadonlyArray<readonly [string, string]>> => {
  const text = await readFile(join(root, path), "utf-8").catch(missingOnly)

  return text === null ? [] : [[path, text]]
}

const pageFiles = (root: string) =>
  Effect.promise(async () => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true })

    const files = entries
      .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"))
      .filter((path) => /^(journals|pages|whiteboards|logseq)\//u.test(path))
      .toSorted()

    const read = await Promise.all(files.map(async (path) => await pageFile(root, path)))

    return Object.fromEntries(read.flat())
  })

const folderWith = (files: Readonly<Record<string, string>>) =>
  Effect.tap(tempFolder, (root) =>
    Effect.promise(async () => {
      for (const [path, text] of Object.entries(files)) {
        await mkdir(join(root, ...path.split("/").slice(0, -1)), { recursive: true })
        await writeFile(join(root, path), text)
      }
    }),
  )

const logseqWrites = (
  root: string,
  path: string,
  text: string,
  meanwhile: () => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const handle = yield* Effect.promise(async () => await open(join(root, path), "r+"))
    const bytes = Buffer.from(text)
    const half = Math.floor(bytes.length / 2)
    yield* Effect.promise(async () => {
      await handle.truncate(0)
    })
    yield* Effect.promise(async () => await handle.write(bytes.subarray(0, half), 0, half, 0))
    yield* Effect.orDie(meanwhile())
    yield* TestClock.adjust("300 millis")
    yield* Effect.promise(
      async () => await handle.write(bytes.subarray(half), 0, bytes.length - half, half),
    )
    yield* Effect.promise(async () => {
      await handle.close()
    })
  })

const read = (root: string, path: string) =>
  Effect.promise(async () => await readFile(join(root, path), "utf-8").catch(missingOnly))

const settled = (root: string, device = "laptop") =>
  until(storeOf(`${device}:${root}`).version, Option.isSome)

const rescan = (root: string, core: Effect.Success<ReturnType<typeof coreOn>>) =>
  Effect.gen(function* () {
    const version = storeOf(`laptop:${root}`).version
    const previous = yield* version
    yield* core.CheckFiles()
    yield* until(version, (next) => Option.isSome(next) && next !== previous)
  })

const onPhone = (root: string, edit: (graph: Graph["Service"]) => Effect.Effect<void>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const phone = DeviceId.make("phone")

      const graph = Context.get(
        yield* Layer.build(
          Graph.layer({ peer: PeerId.make("4242"), snapshot: Option.none(), updates: [] }).pipe(
            Layer.provide(WebCrypto),
          ),
        ),
        Graph,
      )

      const vault = Context.get(
        yield* Layer.build(
          vaultLayer({
            device: phone,
            members: [phone],
            compactAfterFiles: 1e6,
            compactEvery: 0,
          }).pipe(Layer.provide(nodeVault(root))),
        ),
        Vault,
      )

      yield* Effect.orDie(vault.sync(vaultReplica(graph)))
      yield* edit(graph)
      yield* graph.flush((update) => Effect.orDie(vault.writeUpdate(update.bytes)))
    }),
  )

const share = (from: string, to: string) => {
  const copy = async (dir: string) => {
    await cp(join(from, dir), join(to, dir), { recursive: true, force: false })
  }

  return Effect.promise(async () => {
    await copy("updates")
    await copy("snapshots").catch(missingOnly)
    await copy("seen")
  })
}

const named = <A extends { readonly title: string }>(items: readonly A[], title: string) =>
  items.find((item) => item.title === title) ?? assert.fail(`no page titled ${title}`)

const nothing: readonly string[] = []

const fixtures = [
  "og-syntax-mix",
  "org-and-front-matter",
  "whiteboards",
  "showcase",
  "duplicated-block-ids",
  "empty-files",
  "forward-block-refs",
  "recursive-block-refs",
  "legacy-journal-file-refs",
  "pdf-highlights",
]

describe("the markdown mirror", () => {
  it.effect("turning it on rewrites none of a Logseq folder's files", () =>
    Effect.gen(function* () {
      const changed: string[] = []

      for (const name of fixtures) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const root = yield* copyOf(name)
            const before = yield* pageFiles(root)
            const core = yield* coreOn(root)
            yield* core.OpenGraph({ graph: name })
            yield* settled(root)
            yield* rescan(root, core)
            const after = yield* pageFiles(root)

            for (const [path, text] of Object.entries(before)) {
              if (after[path] !== text) {
                changed.push(`${name}/${path}`)
              }
            }

            for (const path of Object.keys(after)) {
              if (!(path in before) && path !== "logseq/config.edn") {
                changed.push(`${name}/+${path}`)
              }
            }
          }),
        )
      }

      assert.deepStrictEqual(changed, [])
    }),
  )

  it.effect("the Getting started graph opens with every file matched to its page", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* tempFolder
        const files = demoGraph(journalDayOf(yield* Clock.currentTimeMillis))

        const core = yield* coreOn(root, "laptop", nodeStorage(root), { version: 1, files }, false)

        yield* core.OpenGraph({ graph: "demo" })
        yield* core.CheckFiles()
        yield* settled(root)
        yield* rescan(root, core)
        const status = yield* Effect.orDie(Stream.runHead(core.WatchMirror()))
        const after = yield* pageFiles(root)
        assert.deepStrictEqual(
          {
            left: Option.map(status, (found) => found.left.map((file) => file.path)),
            changed: files.filter((file) => after[file.path] !== file.text).map((f) => f.path),
            namespaced: files.some((file) => file.path.includes("___")),
          },
          { left: Option.some(nothing), changed: nothing, namespaced: true },
        )
      }),
    ),
  )

  const formats: ReadonlyArray<
    readonly [string, string, string, Readonly<Record<string, string>>]
  > = [
    [
      "triple-lowbar",
      "{:file/name-format :triple-lowbar}",
      "pages/projects___Cold frame.md",
      {
        "pages/projects___Seed tray.md": "- sow",
        "pages/v1.2 notes.md": "- ship",
        "pages/a___%5Fb.md": "- odd",
      },
    ],
    [
      "legacy",
      "{}",
      "pages/projects%2FCold frame.md",
      {
        "pages/projects%2FSeed tray.md": "- sow",
        "pages/v1.2 notes.md": "title:: v1.2 notes\n\n- ship",
        "pages/a%2F_b.md": "- odd",
      },
    ],
    [
      "legacy dots",
      "{}",
      "pages/projects.Cold frame.md",
      {
        "pages/projects%2FSeed tray.md": "- sow",
        "pages/v1.2 notes.md": "title:: v1.2 notes\n\n- ship",
        "pages/a%2F_b.md": "- odd",
      },
    ],
  ]

  for (const [format, config, existing, written] of formats) {
    it.effect(`namespaced pages round trip under the ${format} file names`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "logseq/config.edn": config, [existing]: "- glass" })
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: format })
          yield* core.CheckFiles()
          yield* settled(root)
          const frame = named(yield* core.GetPages(), "projects/Cold frame")
          const glass = (yield* core.GetPage({ pageId: frame.id })).blocks[0]

          if (glass === undefined) {
            return assert.fail("Cold frame has no block")
          }

          yield* core.Dispatch({
            command: { _tag: "EditText", blockId: glass.id, from: 5, to: 5, insert: " lid" },
          })

          for (const [title, text] of [
            ["projects/Seed tray", "sow"],
            ["v1.2 notes", "ship"],
            ["a/_b", "odd"],
          ] as const) {
            const pageId =
              (yield* core.Dispatch({ command: { _tag: "CreatePage", title } })).flatMap((event) =>
                event._tag === "PageUpserted" ? [event.page.id] : [],
              )[0] ?? assert.fail(`no page ${title}`)

            yield* core.Dispatch({
              command: { _tag: "InsertBlock", pageId, parentId: null, text },
            })
          }

          const files = yield* until(pageFiles(root), (found) =>
            Object.keys(written).every((path) => path in found),
          )

          const status = yield* Effect.orDie(Stream.runHead(core.WatchMirror()))

          const reread = yield* folderWith(
            Object.fromEntries(
              Object.entries(files).flatMap(([path, text]) =>
                path.startsWith("pages/") ? [[path, text]] : [],
              ),
            ),
          )

          yield* Effect.promise(async () => {
            await writeFile(join(reread, "logseq", "config.edn"), config).catch(async () => {
              await mkdir(join(reread, "logseq"))
              await writeFile(join(reread, "logseq", "config.edn"), config)
            })
          })
          const again = yield* coreOn(reread, "reader")
          yield* again.OpenGraph({ graph: `${format} again` })

          const titles = (yield* again.GetPages())
            .filter((page) => page.journalDay === null)
            .map((page) => page.title)
            .toSorted()

          assert.deepStrictEqual(
            {
              left: Option.map(status, (found) => found.left.map((file) => file.path)),
              existing: files[existing] ?? "",
              written: Object.fromEntries(
                Object.keys(written).map((path) => [path, files[path] ?? ""]),
              ),
              titles,
            },
            {
              left: Option.some(nothing),
              existing: "- glass lid",
              written: { ...written },
              titles: ["a/_b", "projects/Cold frame", "projects/Seed tray", "v1.2 notes"],
            },
          )
        }),
      ),
    )
  }

  it.effect("an edit reaches its page's file within two seconds, and no other file changes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOf("og-syntax-mix")
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        yield* settled(root)
        const before = yield* pageFiles(root)
        const tasks = yield* core.GetPage({ pageId: named(yield* core.GetPages(), "tasks").id })
        const voice = tasks.blocks[2] ?? assert.fail("tasks has no third block")
        yield* core.Dispatch({
          command: { _tag: "EditText", blockId: voice.id, from: 0, to: 1, insert: "We" },
        })

        const expected = (before["pages/tasks.md"] ?? "")
          .replace(
            "- I recorded a [[voice note]].\n  - TODO",
            "- We recorded a [[voice note]].\n\t- TODO",
          )
          .trimEnd()

        yield* TestClock.adjust("2 seconds")
        yield* TestClock.withLive(
          Effect.repeat(read(root, "pages/tasks.md"), {
            until: (text) => text === expected,
            schedule: Schedule.spaced("1 millis"),
          }),
        )
        const after = yield* pageFiles(root)

        const others = Object.keys(before).filter(
          (path) => path !== "pages/tasks.md" && after[path] !== before[path],
        )

        assert.deepStrictEqual(
          { tasks: after["pages/tasks.md"], others },
          { tasks: expected, others: [] },
        )
      }),
    ),
  )

  it.effect("a ref to a block on another page writes the block's id:: into that page's file", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOf("og-syntax-mix")
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        yield* settled(root)
        const pages = yield* core.GetPages()
        const tasks = yield* core.GetPage({ pageId: named(pages, "tasks").id })
        const target = tasks.blocks[1] ?? assert.fail("tasks has no second block")
        const headings = yield* core.GetPage({ pageId: named(pages, "headings").id })
        const source = headings.blocks[0] ?? assert.fail("headings has no block")
        yield* core.Dispatch({
          command: {
            _tag: "EditText",
            blockId: source.id,
            from: source.text.length,
            to: source.text.length,
            insert: ` ((${target.id}))`,
          },
        })

        const tasksFile = yield* until(read(root, "pages/tasks.md"), (text) =>
          (text ?? "").includes(`id:: ${target.id}`),
        )

        assert.include(tasksFile ?? "", `- DONE\n  id:: ${target.id}\n`)
      }),
    ),
  )

  it.effect(
    "a reference added during a folder scan writes the target id before the mirror settles",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "pages/a.md": "- target", "pages/b.md": "- source" })
          const disk = nodeStorage(root)
          const reading = yield* Latch.make(false)
          const resume = yield* Latch.make(false)
          let pause = false

          const core = yield* coreOn(root, "laptop", {
            ...disk,
            read: (path) =>
              pause && path === "pages/a.md"
                ? Effect.andThen(reading.open, Effect.andThen(resume.await, disk.read(path)))
                : disk.read(path),
          })

          yield* core.OpenGraph({ graph: "ab" })
          const pages = yield* core.GetPages()

          const target =
            (yield* core.GetPage({ pageId: named(pages, "a").id })).blocks[0] ??
            assert.fail("missing target")

          const source =
            (yield* core.GetPage({ pageId: named(pages, "b").id })).blocks[0] ??
            assert.fail("missing source")

          pause = true
          yield* TestClock.adjust("1 second")
          yield* reading.await
          const ref = ` ((${target.id}))`
          yield* core.Dispatch({
            command: { _tag: "EditText", blockId: source.id, from: 6, to: 6, insert: ref },
          })
          yield* resume.open
          yield* settled(root)
          assert.deepStrictEqual(
            [yield* read(root, "pages/a.md"), yield* read(root, "pages/b.md")],
            [`- target\n  id:: ${target.id}`, `- source${ref}`],
          )
        }),
      ),
  )

  it.effect("a rename writes the new file and moves the old one to logseq/.recycle", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOf("og-syntax-mix")
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        yield* settled(root)
        const before = yield* pageFiles(root)
        const queries = named(yield* core.GetPages(), "queries")
        yield* core.Dispatch({
          command: { _tag: "RenamePage", pageId: queries.id, title: "Saved queries" },
        })
        const moved = yield* until(read(root, "pages/Saved queries.md"), (text) => text !== null)

        const recycled = yield* until(
          read(root, "logseq/.recycle/pages_queries.md"),
          (text) => text !== null,
        )

        assert.deepStrictEqual(
          {
            moved,
            recycled,
            old: yield* until(read(root, "pages/queries.md"), (text) => text === null),
          },
          {
            moved: (before["pages/queries.md"] ?? "").trimEnd(),
            recycled: before["pages/queries.md"],
            old: null,
          },
        )
      }),
    ),
  )

  it.effect(
    "a rename made before the mirror's first pass still moves the file, and adds no page",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* copyOf("og-syntax-mix")
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "og" })
          const before = yield* pageFiles(root)
          const queries = named(yield* core.GetPages(), "queries")
          yield* core.Dispatch({
            command: { _tag: "RenamePage", pageId: queries.id, title: "Saved queries" },
          })

          const recycled = yield* until(
            read(root, "logseq/.recycle/pages_queries.md"),
            (text) => text !== null,
          )

          yield* settled(root)
          const titles = (yield* core.GetPages()).map((page) => page.title)
          assert.deepStrictEqual(
            {
              moved: yield* read(root, "pages/Saved queries.md"),
              recycled,
              old: yield* read(root, "pages/queries.md"),
              pages: titles.filter((title) => title.toLowerCase().includes("queries")),
            },
            {
              moved: (before["pages/queries.md"] ?? "").trimEnd(),
              recycled: before["pages/queries.md"] ?? "",
              old: null,
              pages: ["Saved queries"],
            },
          )
        }),
      ),
  )

  it.effect("a page whose file names it apart from its title keeps writing to that file", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOf("og-syntax-mix")
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        yield* settled(root)
        const before = yield* pageFiles(root)
        const pages = yield* core.GetPages()

        const page =
          pages.find((one) => one.props["title"] !== undefined) ?? assert.fail("no titled page")

        const tree = yield* core.GetPage({ pageId: page.id })
        const last = tree.blocks.at(-1) ?? assert.fail("the titled page has no block")
        yield* core.Dispatch({
          command: {
            _tag: "EditText",
            blockId: last.id,
            from: last.text.length,
            to: last.text.length,
            insert: " (edited)",
          },
        })

        const text = yield* until(read(root, "pages/file name differs.md"), (found) =>
          (found ?? "").includes("(edited)"),
        )

        const after = yield* pageFiles(root)
        assert.deepStrictEqual(
          {
            edited: (text ?? "").includes("(edited)"),
            added: Object.keys(after).filter((path) => !(path in before)),
          },
          { edited: true, added: [] },
        )
      }),
    ),
  )

  it.effect(
    "Logseq desktop's half-written save merges in once, next to an edit made in seqno meanwhile",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "pages/plans.md": "- a\n- b\n\t- b1\n- c" })
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "plans" })
          yield* settled(root)
          const before = yield* core.GetPage({ pageId: named(yield* core.GetPages(), "plans").id })

          const id = (text: string) =>
            before.blocks.find((block) => block.text === text)?.id ?? assert.fail(`no ${text}`)

          const saved = "- b edited in Logseq\n\t- b1\n\t- b2 added in Logseq\n- c"
          yield* logseqWrites(root, "pages/plans.md", saved, () =>
            Effect.asVoid(
              core.Dispatch({
                command: {
                  _tag: "EditText",
                  blockId: id("c"),
                  from: 1,
                  to: 1,
                  insert: " typed in seqno",
                },
              }),
            ),
          )
          const merged = "- b edited in Logseq\n\t- b1\n\t- b2 added in Logseq\n- c typed in seqno"
          yield* until(read(root, "pages/plans.md"), (text) => text === merged)
          const after = yield* core.GetPage({ pageId: before.page.id })
          const added = after.blocks[2] ?? assert.fail("missing the added block")
          assert.isFalse(before.blocks.some((block) => block.id === added.id))
          const status = yield* Effect.orDie(Stream.runHead(core.WatchMirror()))
          assert.deepStrictEqual(
            {
              file: (yield* read(root, "pages/plans.md")) ?? "no file",
              blocks: after.blocks.map((block) => [block.id, block.parentId ?? "top", block.text]),
              left: Option.match(status, {
                onNone: () => ["no status"],
                onSome: (found) => found.left.map((file) => file.path),
              }),
            },
            {
              file: merged,
              blocks: [
                [id("b"), "top", "b edited in Logseq"],
                [id("b1"), id("b"), "b1"],
                [added.id, id("b"), "b2 added in Logseq"],
                [id("c"), "top", "c typed in seqno"],
              ],
              left: new Array<string>(),
            },
          )
        }),
      ),
  )

  it.effect(
    "a page made, and a page deleted, in Logseq desktop are made and deleted in seqno",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "pages/plans.md": "- a", "pages/old.md": "- gone soon" })
          const core = yield* coreOn(root)
          yield* core.OpenGraph({ graph: "plans" })
          yield* settled(root)
          const config = yield* read(root, "logseq/config.edn")
          yield* Effect.promise(async () => {
            await writeFile(join(root, "pages", "fresh.md"), "- hello\n\t- child")
          })
          yield* Effect.promise(async () => {
            await rm(join(root, "pages", "old.md"))
          })
          yield* core.CheckFiles()

          const titles = yield* until(
            Effect.map(Effect.orDie(core.GetPages()), (pages) =>
              pages.map((page) => page.title).toSorted(),
            ),
            (found) => found.includes("fresh") && !found.includes("old"),
          )

          const fresh = yield* core.GetPage({ pageId: named(yield* core.GetPages(), "fresh").id })
          yield* rescan(root, core)
          assert.deepStrictEqual(
            {
              titles: titles.filter((title) => ["fresh", "old", "plans"].includes(title)),
              fresh: fresh.blocks.map((block) => block.text),
              files: yield* pageFiles(root),
            },
            {
              titles: ["fresh", "plans"],
              fresh: ["hello", "child"],
              files: {
                "logseq/config.edn": config,
                "pages/fresh.md": "- hello\n\t- child",
                "pages/plans.md": "- a",
              },
            },
          )
        }),
      ),
  )

  it.effect("a page file that appears empty and fills in later gets its blocks", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* folderWith({ "pages/plans.md": "- a" })
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "plans" })
        yield* settled(root)
        yield* Effect.promise(async () => {
          await writeFile(join(root, "pages", "late.md"), "")
        })
        yield* core.CheckFiles()
        yield* until(
          Effect.map(Effect.orDie(core.GetPages()), (pages) =>
            pages.some((page) => page.title === "late"),
          ),
          (found) => found,
        )
        yield* Effect.promise(async () => {
          await writeFile(join(root, "pages", "late.md"), "- hello\n\t- child")
        })
        yield* core.CheckFiles()
        const late = named(yield* core.GetPages(), "late")

        const blocks = yield* until(
          Effect.map(Effect.orDie(core.GetPage({ pageId: late.id })), (tree) =>
            tree.blocks.map((block) => block.text),
          ),
          (texts) => texts.length === 2,
        )

        assert.deepStrictEqual(blocks, ["hello", "child"])
      }),
    ),
  )

  it.effect(
    "a device that imports the files before the folder's history arrives never doubles a block",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const laptopRoot = yield* folderWith({ "pages/plans.md": "- a\n- b" })
          const laptop = yield* coreOn(laptopRoot, "laptop")
          yield* laptop.OpenGraph({ graph: "plans" })
          yield* settled(laptopRoot, "laptop")
          const plans = named(yield* laptop.GetPages(), "plans")
          const first = (yield* laptop.GetPage({ pageId: plans.id })).blocks[0]

          if (first === undefined) {
            return assert.fail("plans has no block")
          }

          yield* laptop.Dispatch({
            command: { _tag: "EditText", blockId: first.id, from: 1, to: 1, insert: " edited" },
          })
          yield* until(read(laptopRoot, "pages/plans.md"), (text) => text === "- a edited\n- b")
          const phoneRoot = yield* tempFolder
          yield* Effect.promise(async () => {
            await cp(join(laptopRoot, "pages"), join(phoneRoot, "pages"), { recursive: true })
          })
          const phone = yield* coreOn(phoneRoot, "phone")
          yield* phone.OpenGraph({ graph: "plans on the phone" })
          yield* settled(phoneRoot, "phone")
          yield* share(laptopRoot, phoneRoot)
          yield* share(phoneRoot, laptopRoot)
          yield* laptop.WriteFilesHere()
          yield* phone.WriteFilesHere()

          const outline = (core: typeof laptop) =>
            Effect.gen(function* () {
              const pages = (yield* core.GetPages()).filter((page) => page.title === "plans")

              const trees = yield* Effect.forEach(pages, (page) =>
                core.GetPage({ pageId: page.id }),
              )

              return trees.map((tree) => tree.blocks.map((block) => block.text))
            })

          assert.deepStrictEqual(
            { laptop: yield* outline(laptop), phone: yield* outline(phone) },
            { laptop: [["a edited", "b"]], phone: [["a edited", "b"]] },
          )
        }),
      ),
  )

  it.effect(
    "two histories with two devices each follow a confirmed choice and keep a restorable copy",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const a = yield* folderWith({ "pages/plans.md": "- from the first import" })
          const b = yield* folderWith({ "pages/plans.md": "- from the other import" })

          const first = yield* openAndSync(a, "one")
          yield* openAndSync(a, "two")
          const third = yield* openAndSync(b, "three")
          const fourth = yield* openAndSync(b, "four")
          yield* share(b, a)
          yield* share(a, b)
          yield* first.ChangeSync({ action: { _tag: "RetrySync" } })
          const status = Option.getOrThrow(yield* Stream.runHead(first.WatchSync()))
          assert.lengthOf(status.members, 4)
          assert.lengthOf(status.alternatives, 1)
          const root = status.lineage ?? assert.fail("missing first history")
          yield* first.ChangeSync({
            action: { _tag: "KeepHistory", root, other: status.alternatives },
          })

          yield* Effect.promise(async () => {
            await cp(join(a, "seen", "one.json"), join(b, "seen", "one.json"))
          })

          const outline = (core: typeof first) =>
            Effect.gen(function* () {
              const plans = named(yield* core.GetPages(), "plans")

              return (yield* core.GetPage({ pageId: plans.id })).blocks.map((block) => block.text)
            })

          for (const [name, core] of [
            ["three", third],
            ["four", fourth],
          ] as const) {
            yield* core.ChangeSync({ action: { _tag: "RetrySync" } })
            yield* until(Effect.map(Effect.exit(core.GetPages()), Exit.isFailure), (moved) => moved)
            yield* core.OpenGraph({ graph: name })
            assert.deepStrictEqual(yield* outline(core), ["from the first import"])
            const after = Option.getOrThrow(yield* Stream.runHead(core.WatchSync()))
            assert.deepStrictEqual(after.alternatives, [])
            const backup = after.backup ?? assert.fail("missing backup")
            const copy = yield* tempFolder
            yield* Effect.promise(async () => {
              await cp(join(b, backup), join(copy, "snapshots", backup.split("/").at(-1) ?? ""))
            })
            const recovered = yield* openAndSync(copy, `recovered-${name}`)
            assert.deepStrictEqual(yield* outline(recovered), ["from the other import"])
          }
        }),
      ),
  )

  it.effect(
    "a copy that imported on its own gives way to the folder's, keeping every edit once",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "pages/plans.md": "- a\n- b" })
          const laptop = yield* coreOn(root, "laptop")
          yield* laptop.OpenGraph({ graph: "plans" })
          yield* settled(root, "laptop")

          const blockOf = (core: typeof laptop, index: number) =>
            Effect.gen(function* () {
              const plans = named(yield* core.GetPages(), "plans")
              const block = (yield* core.GetPage({ pageId: plans.id })).blocks[index]

              return block ?? (yield* Effect.die(`plans has no block ${index}`))
            })

          const a = yield* blockOf(laptop, 0)
          const draft = " a long draft the laptop typed and took back"
          yield* laptop.Dispatch({
            command: { _tag: "EditText", blockId: a.id, from: 1, to: 1, insert: draft },
          })
          yield* laptop.Dispatch({
            command: { _tag: "EditText", blockId: a.id, from: 1, to: 1 + draft.length, insert: "" },
          })
          yield* laptop.Dispatch({
            command: { _tag: "EditText", blockId: a.id, from: 1, to: 1, insert: " edited" },
          })
          yield* until(read(root, "pages/plans.md"), (text) => text === "- a edited\n- b")
          yield* Effect.scoped(
            Effect.gen(function* () {
              const alone = yield* tempFolder
              yield* Effect.promise(async () => {
                await cp(join(root, "pages"), join(alone, "pages"), { recursive: true })
              })
              const early = yield* coreOn(alone, "phone")
              yield* early.OpenGraph({ graph: "plans alone" })
              yield* settled(alone, "phone")
              yield* share(alone, root)
            }),
          )
          const phone = yield* coreOn(root, "phone")
          yield* phone.OpenGraph({ graph: "plans on the phone" })
          const b = yield* blockOf(phone, 1)
          yield* phone.Dispatch({
            command: { _tag: "EditText", blockId: b.id, from: 1, to: 1, insert: " phone" },
          })

          const gone = yield* until(
            Effect.map(Effect.exit(phone.GetPages()), Exit.isFailure),
            (failed) => failed,
          )

          yield* phone.OpenGraph({ graph: "plans on the phone" })

          const outline = (core: typeof laptop) =>
            Effect.gen(function* () {
              const pages = (yield* core.GetPages()).filter((page) => page.title === "plans")

              const trees = yield* Effect.forEach(pages, (page) =>
                core.GetPage({ pageId: page.id }),
              )

              return trees.map((tree) => tree.blocks.map((block) => block.text))
            })

          const both = Effect.orDie(Effect.all({ laptop: outline(laptop), phone: outline(phone) }))

          const joined = yield* until(
            Effect.andThen(Effect.orDie(laptop.CheckFiles()), both),
            (found) =>
              JSON.stringify(found) ===
              JSON.stringify({
                laptop: [["a edited", "b phone"]],
                phone: [["a edited", "b phone"]],
              }),
          )

          assert.deepStrictEqual(
            { gone, joined, file: yield* read(root, "pages/plans.md") },
            {
              gone: true,
              joined: { laptop: [["a edited", "b phone"]], phone: [["a edited", "b phone"]] },
              file: "- a edited\n- b phone",
            },
          )
        }),
      ),
  )

  it.effect(
    "two devices on one folder settle on one writer, and writing moves when the other device asks",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* folderWith({ "pages/plans.md": "- a\n- b" })
          const laptop = yield* coreOn(root, "laptop")
          const phone = yield* coreOn(root, "phone")
          yield* Effect.all(
            [
              laptop.OpenGraph({ graph: "plans" }),
              phone.OpenGraph({ graph: "plans on the phone" }),
            ],
            { concurrency: 2 },
          )

          const writerOn = (core: typeof laptop) =>
            Effect.map(Effect.orDie(Stream.runHead(core.WatchMirror())), (status) =>
              Option.getOrNull(Option.map(status, (found) => found.writer)),
            )

          const both = Effect.all({ laptop: writerOn(laptop), phone: writerOn(phone) })

          const settledOn = yield* until(
            both,
            (found) => found.laptop?.device === "laptop" && found.phone?.device === "laptop",
          )

          const edit = (core: typeof laptop, insert: string) =>
            Effect.gen(function* () {
              const plans = named(yield* core.GetPages(), "plans")
              const first = (yield* core.GetPage({ pageId: plans.id })).blocks[0]

              if (first === undefined) {
                return yield* Effect.die("plans has no block")
              }

              yield* core.Dispatch({
                command: { _tag: "EditText", blockId: first.id, from: 1, to: 1, insert },
              })
            })

          yield* edit(phone, " from the phone")

          const viaLaptop = yield* until(
            read(root, "pages/plans.md"),
            (text) => text === "- a from the phone\n- b",
          )

          yield* phone.WriteFilesHere()

          const movedTo = yield* until(
            both,
            (found) => found.laptop?.device === "phone" && found.phone?.device === "phone",
          )

          yield* edit(laptop, " and the laptop")

          const viaPhone = yield* until(
            read(root, "pages/plans.md"),
            (text) => text === "- a and the laptop from the phone\n- b",
          )

          assert.deepStrictEqual(
            { settledOn, viaLaptop, movedTo, viaPhone },
            {
              settledOn: {
                laptop: { device: "laptop", here: true },
                phone: { device: "laptop", here: false },
              },
              viaLaptop: "- a from the phone\n- b",
              movedTo: {
                laptop: { device: "phone", here: false },
                phone: { device: "phone", here: true },
              },
              viaPhone: "- a and the laptop from the phone\n- b",
            },
          )
        }),
      ),
  )

  it.effect("pages/ going missing pauses the mirror and deletes nothing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* folderWith({ "pages/a.md": "- a", "pages/b.md": "- b" })
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "ab" })
        yield* settled(root)
        yield* Effect.promise(async () => {
          await rm(join(root, "pages"), { recursive: true })
        })
        yield* core.CheckFiles()

        const status = yield* until(
          Effect.map(Effect.orDie(Stream.runHead(core.WatchMirror())), Option.getOrNull),
          (found) => found?.paused !== null && found?.paused !== undefined,
        )

        const titles = new Set((yield* core.GetPages()).map((page) => page.title))
        assert.deepStrictEqual(
          { paused: status?.paused, kept: ["a", "b"].map((title) => titles.has(title)) },
          {
            paused:
              "seqno stopped writing Logseq's files: the folder pages is gone, which looks like the graph's folder moved or isn't available. Nothing in seqno was deleted.",
            kept: [true, true],
          },
        )
      }),
    ),
  )

  it.effect("another device's edit reaches the file once this device merges it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* copyOf("og-syntax-mix")
        const core = yield* coreOn(root)
        yield* core.OpenGraph({ graph: "og" })
        yield* settled(root)
        yield* onPhone(root, (graph) =>
          Effect.gen(function* () {
            const pages = yield* graph.pages
            const tasks = pages.find((page) => page.title === "tasks") ?? assert.fail("no tasks")
            const tree = yield* Effect.orDie(graph.page(tasks.id))
            const first = tree.blocks[0] ?? assert.fail("tasks has no block")
            yield* Effect.orDie(
              graph.dispatch({
                _tag: "EditText",
                blockId: first.id,
                from: 4,
                to: 4,
                insert: " from the phone",
              }),
            )
          }),
        )

        const text = yield* until(read(root, "pages/tasks.md"), (found) =>
          (found ?? "").startsWith("- TODO from the phone\n"),
        )

        assert.isTrue((text ?? "").startsWith("- TODO from the phone\n- DONE\n"))
      }),
    ),
  )
})
