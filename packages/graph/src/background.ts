import { Context, Effect, Latch, Scheduler } from "effect"
import type { PageId } from "@seqno/domain"

export const Background = Context.Reference<Scheduler.Scheduler>("@seqno/graph/Background", {
  defaultValue: () => new Scheduler.MixedScheduler(),
})

export const inBackground = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.service(Background), (scheduler) =>
    Effect.provideService(effect, Scheduler.Scheduler, scheduler),
  )

export const loadUnread = (unread: Set<PageId>, register: (id: PageId) => void) =>
  Effect.gen(function* () {
    const requested = yield* Latch.make(false)
    const complete = yield* Latch.make(false)

    yield* Effect.forkScoped(
      Effect.gen(function* () {
        yield* requested.await

        for (const id of unread) {
          register(id)
          unread.delete(id)
          yield* Effect.yieldNow
        }

        yield* complete.open
      }).pipe(inBackground),
    )

    return Effect.suspend(() =>
      unread.size === 0 ? Effect.void : Effect.andThen(requested.open, complete.await),
    )
  })
