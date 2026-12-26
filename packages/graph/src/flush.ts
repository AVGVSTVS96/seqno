import { Effect, Option, Semaphore } from "effect"
import { VersionVector } from "loro-crdt"
import type { LoroDoc } from "loro-crdt"
import type { LocalUpdate, PeerId } from "./graph.ts"

export const openFlush = (doc: LoroDoc, peer: PeerId, lock: Semaphore.Semaphore) =>
  Effect.gen(function* () {
    const flushing = yield* Semaphore.make(1)
    const author = doc.peerIdStr
    const counter = () => doc.oplogVersion().get(author) ?? 0
    const state = { flushed: counter(), pending: Option.none<LocalUpdate>() }

    const next = lock.withPermits(1)(
      Effect.sync(() => {
        const version = doc.oplogVersion()
        const end = version.get(author) ?? 0
        const start = state.flushed

        if (start === end) {
          return Option.none<LocalUpdate>()
        }

        const from = version.toJSON()
        from.set(author, start)
        const bytes = doc.export({ mode: "update", from: VersionVector.parseJSON(from) })

        return Option.some({ peer, start, end, bytes })
      }),
    )

    const flush = <E, R>(write: (update: LocalUpdate) => Effect.Effect<void, E, R>) =>
      flushing.withPermits(1)(
        Effect.gen(function* () {
          const retry = state.pending

          if (Option.isSome(retry)) {
            yield* write(retry.value)
            state.flushed = retry.value.end
            state.pending = Option.none()
          }

          const update = yield* next

          if (Option.isNone(update)) {
            return retry
          }

          state.pending = update
          yield* write(update.value)
          state.flushed = update.value.end
          state.pending = Option.none()

          return update
        }),
      )

    return {
      flush,
      caughtUp: () => counter() === state.flushed,
      restored: () => {
        state.flushed = counter()
      },
    }
  })
