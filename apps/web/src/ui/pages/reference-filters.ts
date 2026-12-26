import { Predicate, Result } from "effect"
import { refsOf } from "@seqno/dom"
import { normalizePageName } from "@seqno/domain"
import type { BlockId } from "@seqno/domain"
import type { PageTree, Reference } from "@seqno/rpc"
import { printFipp, readEdn } from "@seqno/syntax"
import { trailOf } from "./model.ts"

export type ReferenceFilters = ReadonlyMap<string, boolean>

export const readFilters = (value: string | undefined): ReferenceFilters => {
  const filters = new Map<string, boolean>()

  if (value === undefined) {
    return filters
  }

  const parsed = Result.getOrElse(readEdn(value), () => null)

  if (Predicate.isObject(parsed) && parsed._tag === "Map") {
    for (const [name, include] of parsed.entries) {
      if (Predicate.isString(name) && Predicate.isBoolean(include)) {
        filters.set(normalizePageName(name), include)
      }
    }
  }

  return filters
}

export const writeFilters = (filters: ReferenceFilters) =>
  filters.size === 0
    ? null
    : printFipp({ _tag: "Map", entries: [...filters] }, Number.MAX_SAFE_INTEGER).trim()

export const referencePaths = (tree: PageTree, ids: readonly BlockId[]) => {
  const trail = trailOf(tree.blocks)
  const blocks = new Map(tree.blocks.map((block) => [block.id, block]))

  return ids.map((id) => {
    const block = blocks.get(id)
    const path = block === undefined ? [] : [...trail(id), block]
    const names = new Set([tree.page.name, ...path.flatMap((part) => refsOf(part.text))])

    return [id, names] as const
  })
}

export const filterReferences = (
  references: readonly Reference[],
  paths: ReadonlyMap<BlockId, ReadonlySet<string>>,
  filters: ReferenceFilters,
) => {
  if (filters.size === 0) {
    return references
  }

  const selected = [...filters]

  return references.filter(({ blockId }) => {
    const names = paths.get(blockId)

    return names !== undefined && selected.every(([name, include]) => names.has(name) === include)
  })
}

export const filterChoices = (
  references: readonly Reference[],
  paths: ReadonlyMap<BlockId, ReadonlySet<string>>,
  titles: ReadonlyMap<string, string>,
  excluded: ReadonlySet<string>,
) => {
  const counts = new Map<string, number>()

  for (const { blockId } of references) {
    for (const name of paths.get(blockId) ?? []) {
      if (!excluded.has(name) && titles.has(name)) {
        counts.set(name, (counts.get(name) ?? 0) + 1)
      }
    }
  }

  return [...counts]
    .map(([name, count]) => ({ name, count, title: titles.get(name) ?? name }))
    .toSorted((a, b) => b.count - a.count || a.title.localeCompare(b.title))
}
