import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import type { PendingUpdate } from "@seqno/vault"
import { Storage, StorageFailed, makeFakeCloud } from "@seqno/vault"
import { deviceId, openDevice } from "./device.ts"

const folder = () => {
  const cloud = makeFakeCloud({
    seed: 7,
    placeholders: "stub",
    autoDownload: true,
    deliverChance: 1,
  })

  const open = (id: string, peer: `${number}`) =>
    openDevice({ id, peer, members: "discover", storage: cloud.layer(id), compactAfterFiles: 2 })

  return { cloud, open }
}

describe("membership of a picked folder", () => {
  it.effect(
    "an offline member blocks deletion across restarts until removed, and rejoins on return",
    () =>
      Effect.gen(function* () {
        const { cloud, open } = folder()
        const mac = yield* open("mac", "1")
        const phone = yield* open("phone", "2")
        const laptop = yield* open("laptop", "3")
        yield* phone.sync
        cloud.settle()
        yield* mac.type("a")
        yield* mac.type("b")
        yield* mac.sync
        cloud.settle()
        yield* laptop.sync
        cloud.settle()

        const again = yield* open("mac", "4")
        const held = yield* again.sync
        assert.deepStrictEqual(
          held.members.map(({ device }) => device),
          ["laptop", "mac", "phone"],
        )
        assert.deepStrictEqual(held.deleted, [])

        const removed = yield* again.change({
          _tag: "SetMember",
          device: deviceId("phone"),
          removed: true,
        })

        assert.deepStrictEqual(removed.deleted, ["updates/mac/1-0.loro", "updates/mac/1-1.loro"])
        cloud.settle()
        const other = yield* laptop.sync
        assert.deepStrictEqual(
          other.members.filter((one) => one.removed).map((one) => one.device),
          ["phone"],
        )
        cloud.settle()

        const returned = yield* phone.sync
        assert.isFalse(returned.members.some((one) => one.removed))
        assert.strictEqual(phone.text(), "ab")
        cloud.settle()
        assert.isFalse((yield* again.sync).members.some((one) => one.removed))
      }),
  )

  it.effect(
    "a lone syncing writer retains its updates and stops accumulating unwitnessed snapshots",
    () =>
      Effect.gen(function* () {
        const { cloud, open } = folder()
        const mac = yield* open("mac", "1")
        yield* mac.type("a")
        yield* mac.type("b")
        yield* mac.sync
        yield* mac.type("c")
        yield* mac.type("d")
        const held = yield* mac.sync
        assert.deepStrictEqual([held.updates, held.unconfirmed, held.deleted], [4, 1, []])
        cloud.settle()
        assert.lengthOf(
          cloud.files().filter((file) => file.startsWith("snapshots/")),
          1,
        )
        const again = yield* open("mac", "2")
        yield* again.sync
        assert.strictEqual(again.text(), "abcd")
      }),
  )

  it.effect("local-only compaction survives reopening and ends when another writer appears", () =>
    Effect.gen(function* () {
      const { cloud, open } = folder()
      const mac = yield* open("mac", "1")
      yield* mac.change({ _tag: "SetLocalOnly", enabled: true })
      yield* mac.type("a")
      yield* mac.type("b")
      yield* mac.sync
      const again = yield* open("mac", "2")
      const collected = yield* again.sync
      assert.isTrue(collected.localOnly)
      assert.lengthOf(collected.deleted, 2)
      assert.strictEqual(again.text(), "ab")
      cloud.settle()
      const phone = yield* open("phone", "3")
      yield* phone.sync
      cloud.settle()
      const shared = yield* again.change({ _tag: "SetLocalOnly", enabled: true })
      assert.isFalse(shared.localOnly)
      assert.strictEqual(phone.text(), "ab")
    }),
  )
})

it.effect(
  "retries a write whose acknowledgment was lost without rewriting the file or scanning history",
  () =>
    Effect.gen(function* () {
      const { cloud } = folder()
      const calls = { writes: 0, lists: 0 }
      const disk = yield* Effect.provide(Storage, cloud.layer("mac"))

      const storage = Layer.succeed(Storage, {
        ...disk,
        list: (dir) =>
          Effect.andThen(
            Effect.sync(() => calls.lists++),
            disk.list(dir),
          ),
        write: (path, bytes) =>
          Effect.andThen(
            disk.write(path, bytes),
            Effect.suspend(() => {
              calls.writes++

              return Effect.fail(new StorageFailed({ path, reason: "lost acknowledgement" }))
            }),
          ),
      })

      const mac = yield* openDevice({ id: "mac", peer: "1", members: "discover", storage })
      yield* Effect.flip(mac.type("kept"))
      const path = yield* mac.vault.writeUpdate(mac.doc.export({ mode: "update" }))
      assert.deepStrictEqual([path, calls], ["updates/mac/1-0.loro", { writes: 1, lists: 0 }])
    }),
)

it.effect("a truncated local snapshot cannot authorize deletion of the original edits", () =>
  Effect.gen(function* () {
    const { cloud, open } = folder()
    const mac = yield* open("mac", "1")
    yield* mac.change({ _tag: "SetLocalOnly", enabled: true })
    yield* mac.type("a")
    yield* mac.type("b")
    const snapshot = (yield* mac.sync).written[0] ?? assert.fail("no snapshot")
    cloud.settle()
    cloud.put(snapshot, new Uint8Array([1, 2, 3]))
    cloud.settle()
    const checked = yield* mac.sync
    assert.deepStrictEqual([checked.waiting, checked.deleted], [[snapshot], []])
    const again = yield* open("mac", "2")
    yield* again.sync
    assert.strictEqual(again.text(), "ab")
  }),
)

for (const interrupted of ["empty", "written"] as const) {
  it.effect(`recovers a pending update after a crash with an ${interrupted} target`, () =>
    Effect.gen(function* () {
      const { cloud } = folder()
      const disk = yield* Effect.provide(Storage, cloud.layer("mac"))
      let staged = Option.none<Uint8Array>()

      const pending: PendingUpdate = {
        read: Effect.sync(() => staged),
        keep: (bytes) =>
          Effect.sync(() => {
            staged = Option.some(bytes)
          }),
        clear: Effect.sync(() => {
          staged = Option.none()
        }),
      }

      const stopped = Layer.succeed(Storage, {
        ...disk,
        write: (path, bytes) =>
          Effect.andThen(
            disk.write(path, interrupted === "empty" ? new Uint8Array() : bytes),
            Effect.fail(new StorageFailed({ path, reason: "terminated" })),
          ),
      })

      const first = yield* openDevice({
        id: "mac",
        peer: "1",
        members: "discover",
        storage: stopped,
        pending,
      })

      yield* Effect.flip(first.type("unfinished"))

      const again = yield* openDevice({
        id: "mac",
        peer: "2",
        members: "discover",
        storage: cloud.layer("mac"),
        pending,
      })

      yield* again.vault.recover
      yield* again.sync
      assert.strictEqual(again.text(), "unfinished")
      assert.isTrue(Option.isNone(yield* pending.read))
      yield* again.type(" draft")
      cloud.settle()

      const other = yield* openDevice({
        id: "phone",
        peer: "3",
        members: "discover",
        storage: cloud.layer("phone"),
      })

      yield* other.sync
      assert.strictEqual(other.text(), "unfinished draft")
    }),
  )
}
