import { BrowserKeyValueStore } from "@effect/platform-browser"
import { Clock, Effect, Equal, Layer, Option, Schema, Stream } from "effect"
import type { KeyValueStore } from "effect/persistence"
import { AsyncResult, Atom, Reactivity } from "effect/reactivity"
import type { WorkerError } from "effect/workers/WorkerError"
import { BlockId, normalizePageName } from "@seqno/domain"
import type { Command, GraphEvent, Page } from "@seqno/domain"
import { editRequest, pageListKey, reportRejection } from "@seqno/outliner"
import { AssetClient, CoreClient } from "@seqno/rpc"
import type { AppFile, AppFilePath, Asset, GitClient, SkippedFile, SyncAction } from "@seqno/rpc"
import { assetKey, readConfigFlag, readPropertyConfig } from "@seqno/syntax"
import { WorkerAssets, WorkerCore, WorkerGit, attachTab } from "./core.ts"
import {
  BrowserGraphLocations,
  DemoGraph,
  DirectoryHandle,
  GraphLocations,
} from "./graph-locations.ts"

export type AppServices = CoreClient | GraphLocations

export const appLayer = Atom.make<Layer.Layer<AppServices, WorkerError>>(
  Layer.merge(WorkerCore, BrowserGraphLocations),
).pipe(Atom.keepAlive)

export const appRuntime = Atom.runtime((get) => get(appLayer))

const pagesKey = pageListKey

export const GraphSource = Schema.TaggedUnion({
  PickFolder: { handle: Schema.optionalKey(DirectoryHandle) },
  Demo: { name: DemoGraph },
  Recent: { name: Schema.NonEmptyString },
  Resume: { name: Schema.NonEmptyString },
})

export type GraphSource = typeof GraphSource.Type

export const settingsLayer = Atom.make<Layer.Layer<KeyValueStore.KeyValueStore>>(
  BrowserKeyValueStore.layerLocalStorage,
).pipe(Atom.keepAlive)

const settingsRuntime = Atom.runtime((get) => get(settingsLayer))

export const startingGraph = (last: string | null): GraphSource | null =>
  last === null ? null : { _tag: "Resume", name: last }

export const lastGraph = Atom.kvs({
  runtime: settingsRuntime,
  key: "seqno.lastGraph",
  schema: Schema.NullOr(Schema.NonEmptyString),
  defaultValue: (): string | null => null,
}).pipe(Atom.keepAlive)

export const remembersGraph = Atom.make(true).pipe(Atom.keepAlive)

export const graphsOpenedAt = Atom.kvs({
  runtime: settingsRuntime,
  key: "seqno.graphsOpenedAt",
  schema: Schema.Record(Schema.String, Schema.Finite),
  defaultValue: (): Readonly<Record<string, number>> => ({}),
}).pipe(Atom.keepAlive)

export const recentGraphs = appRuntime.atom(
  Effect.flatMap(Effect.service(GraphLocations), (locations) => locations.recent),
)

export const forgetGraph = appRuntime.fn((name: string, get) =>
  Effect.flatMap(Effect.service(CoreClient), (core) => core.ForgetGraph({ graph: name })).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        get.refresh(recentGraphs)
      }),
    ),
  ),
)

export const graphMoves = appRuntime.atom(attachTab).pipe(Atom.keepAlive)

export const saveState = appRuntime
  .atom(Stream.unwrap(Effect.map(Effect.service(CoreClient), (core) => core.WatchSaveState())))
  .pipe(Atom.keepAlive)

export const syncStatus = appRuntime
  .atom(Stream.unwrap(Effect.map(Effect.service(CoreClient), (core) => core.WatchSync())))
  .pipe(Atom.keepAlive)

export const changeSync = appRuntime.fn((action: SyncAction) =>
  Effect.flatMap(Effect.service(CoreClient), (core) => core.ChangeSync({ action })),
)

export const mirrorStatus = appRuntime
  .atom(
    Stream.unwrap(
      Effect.map(Effect.service(CoreClient), (core) =>
        Stream.merge(
          core.WatchMirror(),
          Stream.drain(
            Stream.mapEffect(Stream.fromEventListener(window, "focus"), () =>
              Effect.ignore(core.CheckFiles()),
            ),
          ),
        ),
      ),
    ),
  )
  .pipe(Atom.keepAlive)

export const pagesMadeElsewhere = appRuntime
  .atom(
    Stream.unwrap(
      Effect.map(Effect.service(CoreClient), (core) =>
        Stream.mapEffect(
          Stream.filter(
            core.WatchChanges(),
            (change) =>
              change.madeIn !== "thisTab" &&
              change.events.some(
                (event) => event._tag === "PageUpserted" || event._tag === "PageDeleted",
              ),
          ),
          () => Reactivity.invalidate(pagesKey),
        ),
      ),
    ),
  )
  .pipe(Atom.keepAlive)

export const writeFilesHere = appRuntime.fn(() =>
  Effect.flatMap(Effect.service(CoreClient), (core) => core.WriteFilesHere()),
)

export const mirrorReportClosed = Atom.make("").pipe(Atom.keepAlive)

export const graphLocked = Atom.make(Option.none<string>()).pipe(Atom.keepAlive)

export const importReport = Atom.make<readonly SkippedFile[]>([]).pipe(Atom.keepAlive)

export const graphFolder = Atom.make<string | null>(null).pipe(Atom.keepAlive)

export const attemptedGraph = Atom.make<string | null>(null).pipe(Atom.keepAlive)

export const openGraph = appRuntime
  .fn((source: GraphSource, get) =>
    Effect.gen(function* () {
      const locations = yield* GraphLocations

      const location = yield* GraphSource.match(source, {
        PickFolder: ({ handle }) => locations.pickFolder(handle),
        Demo: ({ name }) => locations.demo(name),
        Recent: ({ name }) => locations.reopen(name),
        Resume: ({ name }) => locations.resume(name),
      })

      const core = yield* CoreClient
      const graph = location.name
      get.set(attemptedGraph, graph)

      const opened = yield* core.OpenGraph({ graph }).pipe(
        Effect.catchTag("GraphLocked", () =>
          Effect.suspend(() => {
            get.set(graphLocked, Option.some(graph))

            return core.OpenGraph({ graph, wait: true })
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                get.set(graphLocked, Option.none())
              }),
            ),
          ),
        ),
      )

      const now = yield* Clock.currentTimeMillis
      get.set(graphFolder, location._tag === "FolderGraph" ? graph : null)
      get.set(importReport, opened.skipped)

      if (get.registry.get(remembersGraph)) {
        get.set(lastGraph, graph)
      }

      get.set(graphsOpenedAt, { ...get.registry.get(graphsOpenedAt), [graph]: now })

      return opened
    }),
  )
  .pipe(Atom.keepAlive)

export const assetLayer = Atom.make<Layer.Layer<AssetClient, WorkerError>>(WorkerAssets).pipe(
  Atom.keepAlive,
)

export const assetRuntime = Atom.runtime((get) => get(assetLayer))

export const gitLayer = Atom.make<Layer.Layer<GitClient, WorkerError>>(WorkerGit).pipe(
  Atom.keepAlive,
)

export const gitRuntime = Atom.runtime((get) => get(gitLayer))

const noAssets: readonly Asset[] = []

export const graphAssets = assetRuntime
  .atom(Stream.unwrap(Effect.map(Effect.service(AssetClient), (client) => client.WatchAssets())))
  .pipe(Atom.keepAlive)

export const appFilesWatch = appRuntime
  .atom(Stream.unwrap(Effect.map(Effect.service(CoreClient), (core) => core.WatchAppFiles())))
  .pipe(Atom.keepAlive)

const noAppFiles: readonly AppFile[] = []

export const appFiles = Atom.make((get) =>
  AsyncResult.getOrElse(get(appFilesWatch), () => noAppFiles),
)

export const appFileText = Atom.family((path: AppFilePath) =>
  Atom.make((get) => get(appFiles).find((file) => file.path === path)?.text ?? null),
)

const configText = Atom.make((get) => get(appFileText("logseq/config.edn")) ?? "")

export const propertyConfig = Atom.make((get) => readPropertyConfig(get(configText)))

const bracketsKey = ":ui/show-brackets?"

export const showBrackets = Atom.make((get) => readConfigFlag(get(configText), bracketsKey, true))

export const toggleBrackets = appRuntime.fn((_, get) =>
  Effect.flatMap(Effect.service(CoreClient), (core) =>
    core.SetConfigFlag({ key: bracketsKey, value: !get(showBrackets) }),
  ),
)

export const writeAppFile = appRuntime.fn((file: AppFile) =>
  Effect.flatMap(Effect.service(CoreClient), (core) => core.WriteAppFile(file)),
)

export const assetFiles = Atom.make((get) =>
  AsyncResult.getOrElse(get(graphAssets), () => noAssets),
)

export const assetResolver = Atom.make((get) => {
  const byPath = new Map(get(assetFiles).map((asset) => [asset.path.normalize("NFC"), asset.url]))

  return (path: string) => byPath.get(assetKey(path))
})

const invalidatePages = (events: readonly GraphEvent[]) =>
  events.some((event) => event._tag === "PageUpserted" || event._tag === "PageDeleted")
    ? Reactivity.invalidate(pagesKey)
    : Effect.void

export const dispatch = appRuntime.fn(
  (command: Command, get) =>
    Effect.flatMap(CoreClient, (core) => core.Dispatch({ command })).pipe(
      Effect.tap(invalidatePages),
      (effect) => reportRejection(effect, get),
    ),
  { concurrent: true },
)

export const dispatchAll = appRuntime.fn(
  (commands: readonly Command[], get) =>
    Effect.flatMap(CoreClient, (core) => core.DispatchAll({ commands })).pipe(
      Effect.tap(invalidatePages),
      (effect) => reportRejection(effect, get),
    ),
  { concurrent: true },
)

export const createPage = appRuntime.fn((title: string, get) =>
  Effect.gen(function* () {
    const core = yield* CoreClient
    const created = yield* core.Dispatch({ command: { _tag: "CreatePage", title } })
    const page = created.flatMap((event) => (event._tag === "PageUpserted" ? [event.page] : []))[0]

    if (page !== undefined) {
      const inserted = yield* core.Dispatch({
        command: { _tag: "InsertBlock", pageId: page.id, parentId: null, text: "" },
      })

      const first = inserted.flatMap((event) =>
        event._tag === "BlockUpserted" ? [event.block.id] : [],
      )[0]

      if (first !== undefined) {
        get.set(editRequest, { blockId: first, caret: 0 })
      }
    }

    yield* Reactivity.invalidate(pagesKey)

    return normalizePageName(title)
  }),
)

export const pages = appRuntime
  .atom((get) =>
    Effect.andThen(
      get.result(openGraph, { suspendOnWaiting: true }),
      Effect.flatMap(Effect.service(CoreClient), (core) => core.GetPages()),
    ),
  )
  .pipe(appRuntime.factory.withReactivity(pagesKey))

const pageList = (select: (all: readonly Page[]) => readonly Page[]) =>
  Atom.make((get) =>
    Option.getOrElse(Option.map(AsyncResult.value(get(pages)), select), () => []),
  ).pipe(Atom.withEquality(Equal.equals))

export const journals = pageList((all) =>
  all
    .filter((page) => page.journalDay !== null)
    .toSorted((left, right) => (right.journalDay ?? 0) - (left.journalDay ?? 0)),
)

export const allPages = pageList((all) =>
  all.toSorted((left, right) => left.name.localeCompare(right.name)),
)

export const orgPages = pageList((all) => all.filter((page) => page.format === "org"))

export const favoriteNames = Atom.kvs({
  runtime: settingsRuntime,
  key: "seqno.favorites",
  schema: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  defaultValue: (): Readonly<Record<string, readonly string[]>> => ({}),
}).pipe(Atom.keepAlive)

const openedGraph = (read: <A>(atom: Atom.Atom<A>) => A) =>
  Option.map(AsyncResult.value(read(openGraph)), (opened) => opened.graph)

export const favorites = Atom.make((get): readonly Page[] => {
  const names = Option.match(openedGraph(get), {
    onNone: () => [],
    onSome: (graph) => get(favoriteNames)[graph] ?? [],
  })

  const byName = new Map(
    Option.getOrElse(AsyncResult.value(get(pages)), () => []).map((page) => [page.name, page]),
  )

  return names.flatMap((name) => byName.get(name) ?? [])
}).pipe(Atom.withEquality(Equal.equals))

export const toggleFavorite = Atom.writable(
  () => null,
  (ctx, name: string) => {
    const graph = openedGraph((atom) => ctx.get(atom))

    if (Option.isNone(graph)) {
      return
    }

    const all = ctx.get(favoriteNames)
    const mine = all[graph.value] ?? []

    ctx.set(favoriteNames, {
      ...all,
      [graph.value]: mine.includes(name) ? mine.filter((other) => other !== name) : [...mine, name],
    })
  },
)

export const pageNamed = Atom.family((name: string) =>
  Atom.make((get) =>
    AsyncResult.map(get(pages), (all) =>
      Option.fromNullishOr(all.find((page) => page.name === name)),
    ),
  ),
)

export const ThemeChoice = Schema.Literals(["light", "dark", "system"])

export type ThemeChoice = typeof ThemeChoice.Type

export const theme = Atom.kvs({
  runtime: settingsRuntime,
  key: "seqno.theme",
  schema: ThemeChoice,
  defaultValue: (): ThemeChoice => "system",
}).pipe(Atom.keepAlive)

export const prefersDark = Atom.make(false).pipe(Atom.keepAlive)

export const resolvedTheme = Atom.make((get): "light" | "dark" => {
  const choice = get(theme)

  if (choice !== "system") {
    return choice
  }

  return get(prefersDark) ? "dark" : "light"
})

export const leftSidebarOpen = Atom.kvs({
  runtime: settingsRuntime,
  key: "seqno.leftSidebar",
  schema: Schema.Boolean,
  defaultValue: () => false,
}).pipe(Atom.keepAlive)

export const searchOpen = Atom.make(false).pipe(Atom.keepAlive)

export const SidebarItem = Schema.TaggedUnion({
  Page: { name: Schema.String },
  Block: { blockId: BlockId },
  Help: {},
  PageGraph: {},
  Slides: { name: Schema.String },
})

export type SidebarItem = typeof SidebarItem.Type

export const SidebarAction = Schema.TaggedUnion({
  Open: { item: SidebarItem },
  Close: { item: SidebarItem },
  Toggle: {},
  Clear: {},
})

export type SidebarAction = typeof SidebarAction.Type

export interface RightSidebar {
  readonly open: boolean
  readonly items: readonly SidebarItem[]
}

export const sidebarItemKey = (item: SidebarItem) =>
  SidebarItem.match(item, {
    Page: ({ name }) => `page:${normalizePageName(name)}`,
    Block: ({ blockId }) => `block:${blockId}`,
    Help: () => "help",
    PageGraph: () => "page-graph",
    Slides: ({ name }) => `slides:${normalizePageName(name)}`,
  })

const without = (items: readonly SidebarItem[], item: SidebarItem) =>
  items.filter((other) => sidebarItemKey(other) !== sidebarItemKey(item))

const sidebarAfter = (state: RightSidebar, action: SidebarAction): RightSidebar =>
  SidebarAction.match(action, {
    Open: ({ item }) => ({ open: true, items: [item, ...without(state.items, item)] }),
    Close: ({ item }) => ({ ...state, items: without(state.items, item) }),
    Toggle: () => ({ ...state, open: !state.open }),
    Clear: () => ({ open: false, items: [] }),
  })

const sidebarState = Atom.make<RightSidebar>({ open: false, items: [] }).pipe(Atom.keepAlive)

export const rightSidebar = Atom.writable(
  (get) => get(sidebarState),
  (ctx, action: SidebarAction) => {
    ctx.set(sidebarState, sidebarAfter(ctx.get(sidebarState), action))
  },
).pipe(Atom.keepAlive)
