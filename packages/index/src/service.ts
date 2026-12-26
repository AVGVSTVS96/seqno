import {
  Array as Arr,
  Context,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import { Reactivity } from "effect/reactivity"
import { BlockId, PageId, normalizePageName } from "@seqno/domain"
import type { Page, GraphEvent } from "@seqno/domain"
import { defaultPropertyConfig } from "@seqno/syntax"
import type { PropertyConfig } from "@seqno/syntax"
import { titleIn } from "./facets.ts"
import { indexer } from "./indexer.ts"
import { insertNewBlocks } from "./insert.ts"
import { REBUILT } from "./keys.ts"
import { liveQueries } from "./queries.ts"
import type { BlockEdit } from "./queries.ts"
import type { Changes, ReadKey } from "./keys.ts"
import {
  RELAXED,
  SCHEMA_VERSION,
  readStamp,
  recreate,
  schemaVersion,
  writeStamp,
} from "./schema.ts"
import { Sqlite } from "./sqlite.ts"
import type { Row, SqlValue, Statements, IndexError } from "./sqlite.ts"

export interface LiveQuery {
  readonly sql: string
  readonly params: readonly SqlValue[]
  readonly reads: readonly ReadKey[]
}

export const BlockHit = Schema.Struct({ blockId: BlockId, pageId: PageId, text: Schema.String })

export type BlockHit = typeof BlockHit.Type

export const PageHit = Schema.Struct({ pageId: PageId, title: Schema.String })

export type PageHit = typeof PageHit.Type

export interface SearchResult {
  readonly pages: readonly PageHit[]
  readonly blocks: readonly BlockHit[]
}

export const PageStat = Schema.Struct({
  pageId: PageId,
  backlinks: Schema.Int,
  created: Schema.NullOr(Schema.Number),
  updated: Schema.NullOr(Schema.Number),
})

export type PageStat = typeof PageStat.Type

export const ReferencedPage = Schema.Struct({
  name: Schema.String,
  title: Schema.String,
  tag: Schema.Boolean,
  backlinks: Schema.Int,
  created: Schema.NullOr(Schema.Number),
  updated: Schema.NullOr(Schema.Number),
})

export type ReferencedPage = typeof ReferencedPage.Type

export const GraphPage = Schema.Struct({
  name: Schema.String,
  title: Schema.String,
  day: Schema.NullOr(Schema.Int),
  exists: Schema.Boolean,
  tag: Schema.Boolean,
  created: Schema.NullOr(Schema.Number),
})

export type GraphPage = typeof GraphPage.Type

export interface PagesGraph {
  readonly pages: readonly GraphPage[]
  readonly links: ReadonlyArray<readonly [string, string]>
}

const REBUILD_BATCH = 2000
const NAMES_PER_WRITE = 250

const decodeBlockHit = Schema.decodeUnknownSync(BlockHit)
const decodePageHit = Schema.decodeUnknownSync(PageHit)
const decodePageStat = Schema.decodeUnknownSync(PageStat)
const decodeReferencedPage = Schema.decodeUnknownSync(ReferencedPage)
const decodeGraphPage = Schema.decodeUnknownSync(GraphPage)
const decodeName = Schema.decodeUnknownSync(Schema.String)

const blockHits = (rows: readonly Row[]) =>
  rows.map(([blockId, pageId, text]) => decodeBlockHit({ blockId, pageId, text }))

const REFERENCE_ORDER = "ORDER BY p.day IS NULL, p.day DESC, p.name_lc, b.rid"

const BACKLINKS = `
SELECT b.id, p.id, b.content FROM pages me
JOIN page_names n ON n.page = me.rid
JOIN refs r ON r.target = n.name
JOIN blocks b ON b.rid = r.block
JOIN pages p ON p.rid = b.page
WHERE me.id = ? AND b.page != me.rid
GROUP BY b.rid
${REFERENCE_ORDER}`

const BACKLINKS_TO_NAME = `
SELECT b.id, p.id, b.content FROM refs r
JOIN blocks b ON b.rid = r.block
JOIN pages p ON p.rid = b.page
WHERE r.target = ?
GROUP BY b.rid
${REFERENCE_ORDER}`

const PAGE_NAMES = `
SELECT n.name FROM pages me JOIN page_names n ON n.page = me.rid WHERE me.id = ?`

const UNLINKED = `
SELECT b.id, p.id, b.content FROM fts
JOIN blocks b ON b.rid = fts.rowid
JOIN pages p ON p.rid = b.page
JOIN pages me ON me.id = ?1
WHERE fts MATCH ?2 AND b.page != me.rid
AND NOT EXISTS (
  SELECT 1 FROM refs r JOIN page_names n ON n.name = r.target
  WHERE r.block = b.rid AND n.page = me.rid)
${REFERENCE_ORDER}`

const PAGE_STATS = `
SELECT p.id, p.backlinks,
  (SELECT min(created) FROM blocks WHERE page = p.rid),
  (SELECT max(updated) FROM blocks WHERE page = p.rid)
FROM pages p`

const REFERENCED_PAGES = `
WITH named AS (
  SELECT r.target AS target, count(DISTINCT r.block) AS uses, min(r.block) AS first,
    max(r.tag) AS tag, min(b.created) AS created, max(b.updated) AS updated
  FROM refs r JOIN blocks b ON b.rid = r.block
  WHERE NOT EXISTS (SELECT 1 FROM page_names n WHERE n.name = r.target)
  GROUP BY r.target)
SELECT named.target, blocks.content, named.tag, named.uses, named.created, named.updated
FROM named JOIN blocks ON blocks.rid = named.first
ORDER BY named.target`

const referencedOf = (db: Statements) =>
  db.all(REFERENCED_PAGES).map(([name, content, tag, backlinks, created, updated]) =>
    decodeReferencedPage({
      name,
      title:
        Predicate.isString(name) && Predicate.isString(content) ? titleIn(content, name) : name,
      tag: tag === 1,
      backlinks,
      created,
      updated,
    }),
  )

const GRAPH_PAGES = `
SELECT p.name_lc, p.name, p.day, (SELECT min(created) FROM blocks WHERE page = p.rid)
FROM pages p ORDER BY p.name_lc`

const CANONICAL = `
LEFT JOIN page_names n ON n.name = e.target
LEFT JOIN pages dst ON dst.rid = n.page`

const GRAPH_TAGS = `
WITH e(target) AS (SELECT target FROM refs WHERE tag = 1 UNION SELECT tag FROM page_tags)
SELECT DISTINCT coalesce(dst.name_lc, e.target) FROM e ${CANONICAL}`

const GRAPH_LINKS = `
WITH e(page, target) AS (
  SELECT b.page, r.target FROM refs r JOIN blocks b ON b.rid = r.block
  UNION SELECT page, tag FROM page_tags)
SELECT DISTINCT src.name_lc, coalesce(dst.name_lc, e.target)
FROM e JOIN pages src ON src.rid = e.page ${CANONICAL}
WHERE coalesce(dst.name_lc, e.target) != src.name_lc`

const namespaceParent = (name: string) => {
  const slash = name.lastIndexOf("/")

  return slash > 0 ? name.slice(0, slash) : null
}

const graphOf = (db: Statements): PagesGraph => {
  const tags = new Set(db.all(GRAPH_TAGS).map(([name]) => decodeName(name)))

  const pages = [
    ...db.all(GRAPH_PAGES).map(([name, title, day, created]) =>
      decodeGraphPage({
        name,
        title,
        day,
        exists: true,
        tag: tags.has(decodeName(name)),
        created,
      }),
    ),
    ...referencedOf(db).map((page) =>
      decodeGraphPage({
        name: page.name,
        title: page.title,
        day: null,
        exists: false,
        tag: page.tag || tags.has(page.name),
        created: page.created,
      }),
    ),
  ]

  const names = new Set(pages.map((page) => page.name))

  const references = db
    .all(GRAPH_LINKS)
    .map(([source, target]): readonly [string, string] => [decodeName(source), decodeName(target)])

  const namespaces = pages.flatMap((page): ReadonlyArray<readonly [string, string]> => {
    const parent = namespaceParent(page.name)

    return parent !== null && names.has(parent) ? [[page.name, parent]] : []
  })

  const seen = new Set<string>()

  const links = [...references, ...namespaces].filter(([source, target]) => {
    const key = `${source}\u0000${target}`

    if (seen.has(key)) {
      return false
    }

    seen.add(key)

    return true
  })

  return { pages, links }
}

const samePagesGraph = (left: PagesGraph, right: PagesGraph) =>
  left.pages.length === right.pages.length &&
  left.links.length === right.links.length &&
  left.pages.every((page, at) => {
    const other = right.pages[at]

    return (
      other !== undefined &&
      page.name === other.name &&
      page.title === other.title &&
      page.day === other.day &&
      page.exists === other.exists &&
      page.tag === other.tag &&
      page.created === other.created
    )
  }) &&
  left.links.every(
    ([source, target], at) => right.links[at]?.[0] === source && right.links[at]?.[1] === target,
  )

const BLOCK_REF_SOURCES = `SELECT content FROM blocks WHERE instr(content, '((') > 0`

const blockRef = /\(\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)\)/giu

const blockRefCountsOf = (db: Statements) => {
  const counts: Record<string, number> = {}

  for (const [content] of db.all(BLOCK_REF_SOURCES)) {
    if (!Predicate.isString(content)) {
      continue
    }

    const targets = new Set([...content.matchAll(blockRef)].map((m) => (m[1] ?? "").toLowerCase()))

    for (const target of targets) {
      counts[target] = (counts[target] ?? 0) + 1
    }
  }

  return counts
}

const BLOCK_REFERENCES = `
SELECT b.id, p.id, b.content FROM blocks b
JOIN pages p ON p.rid = b.page
WHERE instr(lower(b.content), ?1) > 0
${REFERENCE_ORDER}`

const blockReferencesOf = (db: Statements, blockId: string) =>
  blockHits(db.all(BLOCK_REFERENCES, [`((${blockId.toLowerCase()}))`]))

const phrase = (text: string) => `"${text.replaceAll('"', '""')}"`

const anyPhrase = (names: readonly string[]): string | null => {
  const phrases = names.flatMap((name) => (/[\p{L}\p{N}]/u.test(name) ? [phrase(name)] : []))

  return phrases.length === 0 ? null : phrases.join(" OR ")
}

const namesOf = (db: Statements, pageId: PageId) =>
  db
    .all(PAGE_NAMES, [pageId])
    .map(([name]) => name)
    .filter(Predicate.isString)

const unlinkedOf = (db: Statements, pageId: PageId) => {
  const match = anyPhrase(namesOf(db, pageId))

  return match === null ? [] : blockHits(db.all(UNLINKED, [pageId, match]))
}

const statsOf = (db: Statements) =>
  db
    .all(PAGE_STATS)
    .map(([pageId, backlinks, created, updated]) =>
      decodePageStat({ pageId, backlinks, created, updated }),
    )

const sameBlocks = (left: readonly BlockHit[], right: readonly BlockHit[]) =>
  left.length === right.length &&
  left.every((hit, at) => hit.blockId === right[at]?.blockId && hit.pageId === right[at]?.pageId)

const NAME_READS: readonly ReadKey[] = ["page.name", "page.alias"]
const UNLINKED_READS: readonly ReadKey[] = [...NAME_READS, "text", "ref", "move", "exist"]
const REFERENCED_READS: readonly ReadKey[] = [...NAME_READS, "ref", "exist", "updated"]
const GRAPH_READS: readonly ReadKey[] = [...NAME_READS, "ref", "move", "exist", "page.tag"]
const BLOCK_REF_READS: readonly ReadKey[] = ["text", "exist"]

const STATS_READS: readonly ReadKey[] = [
  ...NAME_READS,
  "ref",
  "move",
  "exist",
  "created",
  "updated",
]

const SEARCH_PAGES = `
SELECT p.id, p.name FROM page_names n JOIN pages p ON p.rid = n.page
WHERE instr(n.name, ?1) > 0
GROUP BY p.rid
ORDER BY min(instr(n.name, ?1)), length(p.name_lc), p.name_lc
LIMIT ?2`

const SEARCH_BLOCKS = `
SELECT b.id, p.id, b.content FROM fts
JOIN blocks b ON b.rid = fts.rowid
JOIN pages p ON p.rid = b.page
WHERE fts MATCH ?1 AND (?3 IS NULL OR p.id = ?3)
  AND (?4 = 0 OR instr(b.content, '\`\`\`') > 0 OR instr(upper(b.content), '#+BEGIN_SRC') > 0)
ORDER BY rank
LIMIT ?2`

const ftsQuery = (text: string): string | null => {
  const terms = text
    .split(/\s+/u)
    .filter((term) => term !== "")
    .map((term) => `"${term.replaceAll('"', '""')}"`)

  return terms.length === 0 ? null : `${terms.join(" ")}*`
}

const PAGE_BLOCKS = `SELECT b.id FROM blocks b JOIN pages p ON p.rid = b.page WHERE p.id = ?`

const decodeBlockId = Schema.decodeUnknownOption(BlockId)
const decodePageId = Schema.decodeUnknownOption(PageId)

const refreshed = (
  db: Statements,
  pageId: PageId,
  events: readonly GraphEvent[],
): readonly GraphEvent[] => {
  if (events.length === 0) {
    return [{ _tag: "PageDeleted", pageId }]
  }

  const kept = new Set(
    events.flatMap((event) => (event._tag === "BlockUpserted" ? [event.block.id] : [])),
  )

  const stale = db
    .all(PAGE_BLOCKS, [pageId])
    .flatMap(([id]) => Option.toArray(decodeBlockId(id)))
    .filter((id) => !kept.has(id))

  return [
    ...stale.map((blockId): GraphEvent => ({ _tag: "BlockDeleted", blockId, pageId })),
    ...events,
  ]
}

export const PropertySettings = Context.Reference<PropertyConfig>("@seqno/index/PropertySettings", {
  defaultValue: () => defaultPropertyConfig,
})

const applyAll = (
  db: Statements,
  events: Iterable<GraphEvent>,
  properties: PropertyConfig,
  edited?: (read: () => BlockEdit) => void,
): Changes => {
  const changes: Changes = new Map()
  const { index, settle } = indexer(db, changes, properties, edited)

  for (const event of events) {
    index(event)
  }

  settle()

  return changes
}

const refreshPage = (
  db: Statements,
  pageId: PageId,
  events: readonly GraphEvent[],
  properties: PropertyConfig,
) => {
  const first = events[0]

  if (events.length > 2 && first?._tag === "PageUpserted" && first.page.id === pageId) {
    applyAll(db, [first], properties)
    const blocks = events.slice(1)

    if (!insertNewBlocks(db, pageId, blocks, properties)) {
      applyAll(db, refreshed(db, pageId, blocks), properties)
    }

    return
  }

  applyAll(db, refreshed(db, pageId, events), properties)
}

const writeNames = (db: Statements, pages: readonly Page[], properties: PropertyConfig) =>
  void applyAll(
    db,
    pages.map((page): GraphEvent => ({ _tag: "PageUpserted", page })),
    properties,
  )

const markUnwritten = (db: Statements, ids: readonly PageId[]) => {
  for (const id of ids) {
    db.run("INSERT OR IGNORE INTO unwritten VALUES (?)", [id])
  }
}

const make = Effect.gen(function* () {
  const sqlite = yield* Sqlite
  const properties = yield* PropertySettings
  const reactivity = yield* Reactivity.make
  const { watchQuery, invalidation } = liveQueries(sqlite, reactivity)
  const writer = yield* Semaphore.make(1)

  const opened = sqlite.use((db) => {
    db.exec(RELAXED)

    return schemaVersion(db) === SCHEMA_VERSION ? readStamp(db) : null
  })

  yield* sqlite.use((db) => {
    db.exec(RELAXED)
  })
  yield* sqlite.transaction((db) => {
    if (schemaVersion(db) !== SCHEMA_VERSION) {
      recreate(db)
    }
  })

  const query = (sql: string, params: readonly SqlValue[] = []) =>
    sqlite.use((db) => db.all(sql, params))

  const watching = <A>(reads: readonly string[], read: Effect.Effect<A, IndexError>) =>
    reactivity.stream([...reads, REBUILT], read)

  const backlinks = (pageId: PageId) => sqlite.use((db) => blockHits(db.all(BACKLINKS, [pageId])))

  const unlinkedReferences = (pageId: PageId) => sqlite.use((db) => unlinkedOf(db, pageId))

  const pageStats = sqlite.use(statsOf)

  const referencedPages = sqlite.use(referencedOf)

  const inWrites = <A>(items: readonly A[], write: (db: Statements, step: A[]) => void) =>
    Effect.forEach(
      Arr.chunksOf(items, NAMES_PER_WRITE),
      (step) =>
        Effect.andThen(
          Effect.yieldNow,
          sqlite.transaction((db) => {
            write(db, step)
          }),
        ),
      { discard: true },
    )

  const naming = <E, R>(
    pages: Effect.Effect<readonly Page[], E, R>,
    write: (read: readonly Page[]) => Effect.Effect<void, IndexError>,
  ) =>
    writer
      .withPermits(1)(Effect.flatMap(pages, write))
      .pipe(Effect.ensuring(reactivity.invalidate([REBUILT])))

  return {
    stamp: sqlite.use(readStamp).pipe(Effect.map(Option.fromNullOr)),

    apply: (events: readonly GraphEvent[]) =>
      sqlite
        .transaction((db) => {
          let edited: (() => BlockEdit) | undefined

          const capture = (read: () => BlockEdit) => {
            edited = read
          }

          const changes = applyAll(
            db,
            events,
            properties,
            events.length === 1 ? capture : undefined,
          )

          return invalidation(changes, edited)
        })
        .pipe(Effect.flatMap(reactivity.invalidate), writer.withPermits(1)),

    rebuild: <E, R>(events: Stream.Stream<GraphEvent, E, R>) =>
      Effect.gen(function* () {
        yield* sqlite.transaction(recreate)
        yield* events.pipe(
          Stream.grouped(REBUILD_BATCH),
          Stream.runForEach((batch) => sqlite.transaction((db) => applyAll(db, batch, properties))),
        )
      }).pipe(Effect.ensuring(reactivity.invalidate([REBUILT])), writer.withPermits(1)),

    start: <E, R>(pages: Effect.Effect<readonly Page[], E, R>) =>
      naming(pages, (read) =>
        Effect.andThen(
          sqlite.transaction(recreate),
          inWrites(read, (db, step) => {
            writeNames(db, step, properties)
            markUnwritten(
              db,
              step.map((page) => page.id),
            )
          }),
        ),
      ),

    owe: <E, R>(ids: readonly PageId[], pages: Effect.Effect<readonly Page[], E, R>) =>
      naming(pages, (read) =>
        Effect.andThen(
          inWrites(ids, markUnwritten),
          inWrites(read, (db, step) => {
            writeNames(db, step, properties)
          }),
        ),
      ),

    unwritten: sqlite.use((db) =>
      db.all("SELECT page FROM unwritten").flatMap(([id]) => Option.toArray(decodePageId(id))),
    ),

    refresh: <E, R, E2 = never, R2 = never>(
      contents: Stream.Stream<readonly [PageId, readonly GraphEvent[]], E, R>,
      written: (pageId: PageId) => Effect.Effect<void, E2, R2> = () => Effect.void,
    ) =>
      Stream.runForEach(contents, ([pageId, events]) =>
        Effect.andThen(
          writer.withPermits(1)(
            sqlite.transaction((db) => {
              refreshPage(db, pageId, events, properties)
              db.run("DELETE FROM unwritten WHERE page = ?", [pageId])
            }),
          ),
          Effect.andThen(written(pageId), Effect.yieldNow),
        ),
      ).pipe(Effect.ensuring(reactivity.invalidate([REBUILT]))),

    image: (stamp: string) =>
      writer.withPermits(1)(
        Effect.andThen(
          sqlite.transaction((db) => {
            writeStamp(db, stamp)
          }),
          sqlite.serialize,
        ),
      ),

    load: (image: Uint8Array) =>
      Effect.gen(function* () {
        const stamp = yield* Effect.andThen(sqlite.deserialize(image), opened).pipe(
          Effect.orElseSucceed(() => null),
        )

        if (stamp === null) {
          yield* sqlite.transaction(recreate)
        }

        return Option.fromNullOr(stamp)
      }).pipe(writer.withPermits(1), Effect.ensuring(reactivity.invalidate([REBUILT]))),

    query,
    watchQuery,

    watch: (live: LiveQuery): Stream.Stream<readonly Row[], IndexError> =>
      reactivity.stream([...live.reads, REBUILT], query(live.sql, live.params)),

    backlinks,

    watchBacklinks: (pageId: PageId): Stream.Stream<readonly BlockHit[], IndexError> =>
      watching(
        NAME_READS,
        sqlite.use((db) => namesOf(db, pageId)),
      ).pipe(
        Stream.switchMap((names) =>
          watching(
            [...NAME_READS, "move", ...names.map((name) => `ref:${name}`)],
            backlinks(pageId),
          ),
        ),
        Stream.changesWith(sameBlocks),
      ),

    watchBacklinksToName: (name: string): Stream.Stream<readonly BlockHit[], IndexError> => {
      const target = normalizePageName(name)

      return watching(
        [...NAME_READS, "move", `ref:${target}`],
        sqlite.use((db) => blockHits(db.all(BACKLINKS_TO_NAME, [target]))),
      ).pipe(Stream.changesWith(sameBlocks))
    },

    unlinkedReferences,

    watchUnlinkedReferences: (pageId: PageId): Stream.Stream<readonly BlockHit[], IndexError> =>
      watching(UNLINKED_READS, unlinkedReferences(pageId)).pipe(Stream.changesWith(sameBlocks)),

    pageStats,

    watchPageStats: watching(STATS_READS, pageStats),

    referencedPages,

    watchReferencedPages: watching(REFERENCED_READS, referencedPages),

    pagesGraph: sqlite.use(graphOf),

    watchPagesGraph: watching(GRAPH_READS, sqlite.use(graphOf)).pipe(
      Stream.changesWith(samePagesGraph),
    ),

    blockRefCounts: sqlite.use(blockRefCountsOf),

    watchBlockRefCounts: watching(BLOCK_REF_READS, sqlite.use(blockRefCountsOf)),

    watchBlockReferences: (blockId: string): Stream.Stream<readonly BlockHit[], IndexError> =>
      watching(
        [...BLOCK_REF_READS, "move"],
        sqlite.use((db) => blockReferencesOf(db, blockId)),
      ).pipe(Stream.changesWith(sameBlocks)),

    search: (
      text: string,
      {
        limit = 20,
        page = null,
        code = false,
      }: {
        readonly limit?: number
        readonly page?: string | null
        readonly code?: boolean
      } = {},
    ): Effect.Effect<SearchResult, IndexError> =>
      sqlite.use((db) => {
        const name = normalizePageName(text)
        const match = ftsQuery(text)

        return {
          pages:
            name === "" || page !== null || code
              ? []
              : db
                  .all(SEARCH_PAGES, [name, limit])
                  .map(([pageId, title]) => decodePageHit({ pageId, title })),
          blocks:
            match === null
              ? []
              : blockHits(db.all(SEARCH_BLOCKS, [match, limit, page, code ? 1 : 0])),
        }
      }),
  }
})

export class Index extends Context.Service<Index, Effect.Success<typeof make>>()(
  "@seqno/index/Index",
) {
  static readonly layer = Layer.effect(Index, make)
}
