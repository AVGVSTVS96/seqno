import { Cause, Effect, Option, Schema } from "effect"
import type { DeviceId } from "@seqno/domain"
import type { PendingUpdate } from "@seqno/vault"
import { StorageFailed } from "@seqno/vault"
import { BlockId, PageId } from "@seqno/domain"
import { SkippedFile } from "@seqno/rpc"

export const KnownText = Schema.Struct({ text: Schema.String, ids: Schema.Array(BlockId) })

export type KnownText = typeof KnownText.Type

export const FileRecord = Schema.Struct({
  page: PageId,
  name: Schema.String,
  size: Schema.Number,
  modified: Schema.Number,
})

export type FileRecord = typeof FileRecord.Type

export const MirrorVersion = Schema.Record(Schema.String, Schema.Int)

export type MirrorVersion = typeof MirrorVersion.Type

export interface MirrorStore {
  readonly skipped: Effect.Effect<readonly SkippedFile[]>
  readonly setSkipped: (files: readonly SkippedFile[]) => Effect.Effect<void>
  readonly tracks: (path: string) => Effect.Effect<boolean>
  readonly records: Effect.Effect<ReadonlyMap<string, FileRecord>>
  readonly texts: (path: string) => Effect.Effect<readonly KnownText[]>
  readonly put: (
    path: string,
    record: FileRecord,
    texts: readonly KnownText[],
  ) => Effect.Effect<void>
  readonly drop: (path: string) => Effect.Effect<void>
  readonly version: Effect.Effect<Option.Option<MirrorVersion>>
  readonly setVersion: (version: MirrorVersion) => Effect.Effect<void>
  readonly clear: Effect.Effect<void>
}

export const memoryMirrorStore = (): MirrorStore => {
  const records = new Map<string, FileRecord>()
  const texts = new Map<string, readonly KnownText[]>()
  const state = { version: Option.none<MirrorVersion>(), skipped: new Array<SkippedFile>() }

  return {
    skipped: Effect.sync(() => state.skipped),
    setSkipped: (files) =>
      Effect.sync(() => {
        state.skipped = [...files]
      }),
    tracks: (path) => Effect.sync(() => records.has(path)),
    records: Effect.sync(() => new Map(records)),
    texts: (path) => Effect.sync(() => texts.get(path) ?? []),
    put: (path, record, known) =>
      Effect.sync(() => {
        records.set(path, record)
        texts.set(path, known)
      }),
    drop: (path) =>
      Effect.sync(() => {
        records.delete(path)
        texts.delete(path)
      }),
    version: Effect.sync(() => state.version),
    setVersion: (version) =>
      Effect.sync(() => {
        state.version = Option.some(version)
      }),
    clear: Effect.sync(() => {
      records.clear()
      texts.clear()
      state.version = Option.none()
    }),
  }
}

const StoredRecord = Schema.Struct({
  graph: Schema.String,
  path: Schema.String,
  record: FileRecord,
})

const StoredTexts = Schema.Struct({ texts: Schema.Array(KnownText) })
const StoredVersion = Schema.Struct({ version: MirrorVersion })

const decodeSkipped = Schema.decodeUnknownOption(Schema.Array(SkippedFile))
const decodeRecords = Schema.decodeUnknownOption(Schema.Array(StoredRecord))
const decodeTexts = Schema.decodeUnknownOption(StoredTexts)
const decodeVersion = Schema.decodeUnknownOption(StoredVersion)

const openDatabase = async () =>
  await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open("seqno-mirror", 1)
    opening.addEventListener("upgradeneeded", () => {
      const records = opening.result.createObjectStore("records", { keyPath: ["graph", "path"] })
      records.createIndex("graph", "graph")
      opening.result.createObjectStore("texts")
      opening.result.createObjectStore("versions")
    })
    opening.addEventListener("success", () => {
      resolve(opening.result)
    })
    opening.addEventListener("error", () => {
      reject(opening.error ?? new Error("IndexedDB open failed"))
    })
  })

let opened: Promise<IDBDatabase> | undefined

const database = Effect.promise(async () => {
  opened ??= openDatabase()

  return await opened
})

type StoreName = "records" | "texts" | "versions"

const run = <A>(
  names: readonly StoreName[],
  mode: IDBTransactionMode,
  body: (transaction: IDBTransaction, done: (value: A) => void) => void,
) =>
  Effect.flatMap(database, (db) =>
    Effect.callback<A>((resume) => {
      const transaction = db.transaction(names, mode)
      let result = Option.none<A>()
      body(transaction, (value) => {
        result = Option.some(value)
      })
      transaction.addEventListener("complete", () => {
        resume(
          Option.match(result, {
            onNone: () => Effect.die(new Error("IndexedDB gave no result")),
            onSome: Effect.succeed,
          }),
        )
      })
      transaction.addEventListener("error", () => {
        resume(Effect.die(transaction.error ?? new Error("IndexedDB request failed")))
      })
      transaction.addEventListener("abort", () => {
        resume(Effect.die(transaction.error ?? new Error("IndexedDB request aborted")))
      })
    }),
  )

const write = (
  names: readonly StoreName[],
  body: (transaction: IDBTransaction, done: () => void) => void,
) =>
  Effect.asVoid(
    run(names, "readwrite", (transaction, done) => {
      body(transaction, () => {
        done(true)
      })
    }),
  )

const read = (name: StoreName, query: (store: IDBObjectStore) => IDBRequest) =>
  run<unknown>([name], "readonly", (transaction, done) => {
    const request = query(transaction.objectStore(name))
    request.addEventListener("success", () => {
      done(request.result)
    })
  })

export const indexedDbMirrorStore = (graph: string): MirrorStore => ({
  skipped: Effect.map(
    read("versions", (store) => store.get(["import", graph])),
    (row) => Option.getOrElse(decodeSkipped(row), () => []),
  ),
  setSkipped: (files) =>
    write(["versions"], (transaction, done) => {
      const store = transaction.objectStore("versions")
      const key = ["import", graph]

      if (files.length === 0) {
        store.delete(key)
      } else {
        store.put(files, key)
      }

      done()
    }),
  tracks: (path) =>
    Effect.map(
      read("records", (records) => records.getKey([graph, path])),
      (key) => key !== undefined,
    ),
  records: Effect.map(
    read("records", (records) => records.index("graph").getAll(IDBKeyRange.only(graph))),
    (rows) =>
      Option.match(decodeRecords(rows), {
        onNone: () => new Map<string, FileRecord>(),
        onSome: (decoded) => new Map(decoded.map((row) => [row.path, row.record])),
      }),
  ),
  texts: (path) =>
    Effect.map(
      read("texts", (texts) => texts.get([graph, path])),
      (row) => Option.match(decodeTexts(row), { onNone: () => [], onSome: (found) => found.texts }),
    ),
  put: (path, record, texts) =>
    write(["records", "texts"], (transaction, done) => {
      transaction.objectStore("records").put({ graph, path, record })
      transaction.objectStore("texts").put({ texts }, [graph, path])
      done()
    }),
  drop: (path) =>
    write(["records", "texts"], (transaction, done) => {
      transaction.objectStore("records").delete([graph, path])
      transaction.objectStore("texts").delete([graph, path])
      done()
    }),
  version: Effect.map(
    read("versions", (versions) => versions.get(graph)),
    (row) => Option.map(decodeVersion(row), (found) => found.version),
  ),
  setVersion: (version) =>
    write(["versions"], (transaction, done) => {
      transaction.objectStore("versions").put({ version }, graph)
      done()
    }),
  clear: write(["records", "texts", "versions"], (transaction, done) => {
    const records = transaction.objectStore("records")
    const texts = transaction.objectStore("texts")
    const listing = records.index("graph").getAllKeys(IDBKeyRange.only(graph))
    listing.addEventListener("success", () => {
      for (const key of listing.result) {
        records.delete(key)
        texts.delete(key)
      }

      transaction.objectStore("versions").delete(graph)
      done()
    })
  }),
})

const journaled = <A, E>(work: Effect.Effect<A, E>) =>
  Effect.catchCause(work, (cause) =>
    Effect.fail(
      new StorageFailed({
        path: "pending update",
        reason: `Could not access this browser's recovery copy. ${String(Cause.squash(cause))}`,
      }),
    ),
  )

export const pendingUpdate =
  (folder: FileSystemDirectoryHandle) =>
  (device: DeviceId): PendingUpdate => {
    const decode = Schema.decodeUnknownEffect(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          folder: Schema.instanceOf(FileSystemDirectoryHandle),
          bytes: Schema.instanceOf(Blob),
        }),
      ),
    )

    let id: string = crypto.randomUUID()
    const key = () => ["pending", device, id]

    return {
      read: journaled(
        Effect.gen(function* () {
          const range = IDBKeyRange.bound(["pending", device], ["pending", device, []])
          const rows = yield* decode(yield* read("versions", (store) => store.getAll(range)))

          for (const row of rows) {
            if (yield* Effect.promise(async () => await folder.isSameEntry(row.folder))) {
              id = row.id

              return Option.some(
                yield* Effect.promise(async () => new Uint8Array(await row.bytes.arrayBuffer())),
              )
            }
          }

          return Option.none()
        }),
      ),
      keep: (bytes) =>
        journaled(
          write(["versions"], (tx, done) => {
            const data =
              bytes.buffer instanceof ArrayBuffer
                ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
                : new Uint8Array(bytes)

            tx.objectStore("versions").put({ id, folder, bytes: new Blob([data]) }, key())
            done()
          }),
        ),
      clear: journaled(
        write(["versions"], (tx, done) => {
          tx.objectStore("versions").delete(key())
          done()
        }),
      ),
    }
  }
