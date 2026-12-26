import { setImmediate } from "node:timers/promises"
import { assert } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

export const until = <A, E>(check: Effect.Effect<A, E>, done: (value: A) => boolean) =>
  Effect.gen(function* () {
    let value = yield* check

    for (let turns = 0; !done(value); turns++) {
      if (turns === 1000) {
        return assert.fail(`mirror did not converge, last value ${JSON.stringify(value)}`)
      }

      yield* TestClock.adjust("100 millis")
      yield* Effect.promise(async () => {
        await setImmediate()
      })
      value = yield* check
    }

    return value
  })
