import init from "@sqlite.org/sqlite-wasm"
import type { Database, PreparedStatement } from "@sqlite.org/sqlite-wasm"
import { Effect } from "effect"
import { layerDriver, toIndexError } from "./sqlite.ts"
import type { Driver, IndexError } from "./sqlite.ts"

const sqlite3 = Effect.tryPromise({ try: async () => await init(), catch: toIndexError })

type Module = Effect.Success<typeof sqlite3>

const deserializer =
  ({ capi, wasm }: Module) =>
  (target: Database, image: Uint8Array) =>
    target.checkRc(
      capi.sqlite3_deserialize(
        target,
        "main",
        wasm.allocFromTypedArray(image),
        image.byteLength,
        image.byteLength,
        capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
      ),
    )

const driverOf = (module: Module, initial: Database): Driver & { readonly close: () => void } => {
  let db = initial
  const into = deserializer(module)
  const cache = new Map<string, PreparedStatement>()

  const prepare = (sql: string) => {
    const cached = cache.get(sql)

    if (cached !== undefined) {
      return cached
    }

    const statement = db.prepare(sql)
    cache.set(sql, statement)

    return statement
  }

  const bound = (sql: string, params: Parameters<Driver["run"]>[1]) => {
    const statement = prepare(sql)

    if (params.length > 0) {
      statement.bind(params)
    }

    return statement
  }

  return {
    close: () => {
      db.close()
    },
    exec: (sql) => void db.exec(sql),
    run: (sql, params) => void bound(sql, params).stepReset(),
    all: (sql, params) => {
      const statement = bound(sql, params)
      const rows: unknown[] = []

      try {
        while (statement.step()) {
          rows.push(statement.get([]))
        }
      } finally {
        statement.reset()
      }

      return rows
    },
    serialize: () => module.capi.sqlite3_js_db_export(db),
    deserialize: (image) => {
      const scratch = new module.oo1.DB(":memory:")

      try {
        into(scratch, image)
        scratch.exec("SELECT count(*) FROM sqlite_schema")
      } catch (error) {
        scratch.close()
        throw error
      }

      cache.clear()
      db.close()
      db = scratch
    },
  }
}

const layerOf = (open: (module: Module) => Effect.Effect<Database, IndexError>) =>
  layerDriver(
    Effect.flatMap(sqlite3, (module) =>
      Effect.acquireRelease(
        Effect.map(open(module), (db) => driverOf(module, db)),
        (driver) => Effect.sync(driver.close),
      ),
    ),
  )

export const layerWasm = (options: { readonly directory: string; readonly file: string }) =>
  layerOf((module) =>
    Effect.gen(function* () {
      const pool = yield* Effect.tryPromise({
        try: async () => await module.installOpfsSAHPoolVfs({ directory: options.directory }),
        catch: toIndexError,
      })

      return yield* Effect.try({
        try: () => new pool.OpfsSAHPoolDb(options.file),
        catch: toIndexError,
      })
    }),
  )

export const layerWasmMemory = layerOf((module) =>
  Effect.try({ try: () => new module.oo1.DB(":memory:"), catch: toIndexError }),
)
