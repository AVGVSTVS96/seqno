import { Clock, Effect, Schedule } from "effect"
import { TestClock } from "effect/testing"

export const until = <A, E>(check: Effect.Effect<A, E>, done: (value: A) => boolean) =>
  TestClock.testClockWith((clock) =>
    clock.withLive(
      Effect.repeat(Effect.provideService(check, Clock.Clock, clock), {
        until: (value) => (done(value) ? true : Effect.as(clock.adjust("100 millis"), false)),
        schedule: Schedule.spaced("1 millis"),
      }),
    ),
  )
