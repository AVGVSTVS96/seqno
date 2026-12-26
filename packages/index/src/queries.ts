import { Effect, Predicate, Result, Stream } from "effect"
import type { Reactivity } from "effect/reactivity"
import { ALIASES_SQL, blockChangeAffects, compileQuery, namesRead, readSet } from "@seqno/query"
import type { BlockFacets, Query, QueryContext } from "@seqno/query"
import { REBUILT, toInvalidation } from "./keys.ts"
import type { Changes } from "./keys.ts"
import { IndexError } from "./sqlite.ts"
import type { Sqlite } from "./sqlite.ts"

export type BlockEdit = readonly [before: BlockFacets, after: BlockFacets]

interface Watcher {
  readonly reads: readonly string[]
  readonly affects: (edit: BlockEdit) => boolean
}

export const liveQueries = (sqlite: Sqlite["Service"], reactivity: Reactivity.Reactivity) => {
  const watchers = new Map<number, Watcher>()
  let serial = 0

  const watchQuery = (query: Query, ctx: QueryContext) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const compiled = yield* Effect.fromResult(compileQuery(query, ctx))
        const asked = yield* Effect.fromResult(namesRead(query, ctx))

        const id = yield* Effect.acquireRelease(
          Effect.sync(() => ++serial),
          (key) => Effect.sync(() => void watchers.delete(key)),
        )

        const run = sqlite.use((db) => {
          const aliases = new Map(
            asked.map((name) => {
              const rows = db.all(ALIASES_SQL, [name])

              return [
                name,
                new Set(rows.map(([alias]) => alias).filter(Predicate.isString)),
              ] as const
            }),
          )

          const names = (name: string) => aliases.get(name) ?? new Set([name])
          const reads = readSet(query, ctx, names)

          if (Result.isFailure(reads)) {
            throw new IndexError({ message: reads.failure.message })
          }

          watchers.set(id, {
            reads: reads.success,
            affects: ([before, after]) => blockChangeAffects(query, ctx, names, before, after),
          })

          return db.all(compiled.sql, compiled.params)
        })

        return reactivity.stream([`query:${id}`, REBUILT], run)
      }),
    )

  const invalidation = (changes: Changes, edited: (() => BlockEdit) | undefined) => {
    const keys = toInvalidation(changes)

    if (watchers.size === 0) {
      return keys
    }

    const touched = new Set(
      [...changes].flatMap(([key, ids]) => [key, ...[...ids].map((id) => `${key}:${id}`)]),
    )

    const query: number[] = []
    let edit: BlockEdit | undefined

    for (const [id, watcher] of watchers) {
      if (
        watcher.reads.some((key) => touched.has(key)) &&
        (edited === undefined || watcher.affects((edit ??= edited())))
      ) {
        query.push(id)
      }
    }

    return { ...keys, query }
  }

  return { watchQuery, invalidation }
}
