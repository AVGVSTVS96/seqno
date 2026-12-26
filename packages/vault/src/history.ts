import { Schema } from "effect"

export const Lineage = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,19}$/u))

export const Choice = Schema.Struct({
  root: Lineage,
  replaced: Schema.Array(Lineage),
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  manual: Schema.Boolean,
})

export type Choice = typeof Choice.Type

const preferred = (a: Choice, b: Choice) =>
  Number(a.manual) - Number(b.manual) || a.revision - b.revision || (a.root < b.root ? 1 : -1)

export const combine = (current: Choice | undefined, heard: Choice): Choice => {
  if (current === undefined) {
    return heard
  }

  const winner = preferred(current, heard) > 0 ? current : heard
  const roots = new Set([current.root, heard.root, ...current.replaced, ...heard.replaced])
  roots.delete(winner.root)

  return { ...winner, replaced: [...roots].toSorted() }
}

export const choose = (
  current: Choice | undefined,
  root: string,
  replaced: readonly string[],
  manual: boolean,
) => combine(current, { root, replaced, revision: (current?.revision ?? 0) + 1, manual })
