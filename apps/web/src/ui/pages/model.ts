import { Schema } from "effect"
import { normalizePageName } from "@seqno/domain"
import type { Block, BlockId, Page, PageId } from "@seqno/domain"
import type { PageStat, ReferencedPage, Reference } from "@seqno/rpc"

export const SortColumn = Schema.Literals(["title", "backlinks", "created", "updated"])

export type SortColumn = typeof SortColumn.Type

export const TableSort = Schema.Struct({
  column: SortColumn,
  descending: Schema.Boolean,
})

export type TableSort = typeof TableSort.Type

export interface ReferenceGroup {
  readonly pageId: PageId
  readonly blockIds: readonly BlockId[]
}

export const groupByPage = (references: readonly Reference[]): readonly ReferenceGroup[] => {
  const groups = new Map<PageId, BlockId[]>()

  for (const { pageId, blockId } of references) {
    const group = groups.get(pageId)

    if (group === undefined) {
      groups.set(pageId, [blockId])
    } else {
      group.push(blockId)
    }
  }

  return [...groups].map(([pageId, blockIds]) => ({ pageId, blockIds }))
}

export const trailOf = (blocks: readonly Block[]) => {
  const byId = new Map(blocks.map((block) => [block.id, block]))

  const parentOf = (block: Block | undefined) =>
    block === undefined || block.parentId === null ? undefined : byId.get(block.parentId)

  return (blockId: BlockId): readonly Block[] => {
    const trail: Block[] = []

    for (let at = parentOf(byId.get(blockId)); at !== undefined; at = parentOf(at)) {
      trail.unshift(at)
    }

    return trail
  }
}

export const outermost = (
  blockIds: readonly BlockId[],
  trail: (blockId: BlockId) => readonly Block[],
): readonly BlockId[] => {
  const chosen = new Set(blockIds)

  return blockIds.filter((id) => !trail(id).some((parent) => chosen.has(parent.id)))
}

const markup: ReadonlyArray<readonly [RegExp, string]> = [
  [/#\[\[([^\]]*)\]\]/gu, "#$1"],
  [/\[\[([^\]]*)\]\]/gu, "$1"],
  [/\[([^\]]*)\]\([^)]*\)/gu, "$1"],
  [/(\*\*|__|~~|==|\^\^|`)/gu, ""],
  [/^#{1,6}\s+/u, ""],
]

export const crumbLabel = (text: string) =>
  markup
    .reduce(
      (line, [pattern, replacement]) => line.replace(pattern, replacement),
      text.split("\n")[0] ?? "",
    )
    .trim()

export interface PageRow {
  readonly page: Pick<Page, "name" | "title" | "journalDay" | "props">
  readonly backlinks: number
  readonly created: number | null
  readonly updated: number | null
}

export const pageRows = (
  pages: readonly Page[],
  stats: readonly PageStat[],
  referenced: readonly ReferencedPage[] = [],
): readonly PageRow[] => {
  const byPage = new Map(stats.map((stat) => [stat.pageId, stat]))

  return [
    ...pages.map((page) => {
      const stat = byPage.get(page.id)

      return {
        page,
        backlinks: stat?.backlinks ?? 0,
        created: stat?.created ?? null,
        updated: stat?.updated ?? null,
      }
    }),
    ...referenced.map(({ name, title, journalDay, backlinks, created, updated }) => ({
      page: { name, title, journalDay, props: {} },
      backlinks,
      created,
      updated,
    })),
  ]
}

const compareBy = (column: SortColumn) => (left: PageRow, right: PageRow) => {
  if (column === "title") {
    return left.page.title.localeCompare(right.page.title)
  }

  const a = left[column]
  const b = right[column]

  if (a === b) {
    return 0
  }

  if (a === null) {
    return -1
  }

  if (b === null) {
    return 1
  }

  return a - b
}

export interface PageFilters {
  readonly tag: string
  readonly backlinks: "all" | "with" | "without"
  readonly source: "all" | "created" | "referenced" | "favorites"
}

export const pageTags = (pages: readonly Page[]) => {
  const tags = new Map<string, string>()

  for (const page of pages) {
    for (const tag of listValues(page.props["tags"] ?? "")) {
      const name = normalizePageName(tag)

      if (!tags.has(name)) {
        tags.set(name, tag)
      }
    }
  }

  return [...tags].toSorted(([a], [b]) => a.localeCompare(b))
}

export const visibleRows = (
  rows: readonly PageRow[],
  options: {
    readonly sort: TableSort
    readonly filter: string
    readonly journals: boolean
    readonly tag?: string
    readonly backlinks?: PageFilters["backlinks"]
  },
): readonly PageRow[] => {
  const needle = options.filter.trim().toLowerCase()
  const compare = compareBy(options.sort.column)
  const tag = normalizePageName(options.tag ?? "")

  return rows
    .filter(
      ({ page, backlinks }) =>
        (options.journals || page.journalDay === null) &&
        (needle === "" || page.title.toLowerCase().includes(needle)) &&
        (options.backlinks !== "with" || backlinks > 0) &&
        (options.backlinks !== "without" || backlinks === 0) &&
        (tag === "" ||
          listValues(page.props["tags"] ?? "").some((value) => normalizePageName(value) === tag)),
    )
    .toSorted((left, right) => {
      const order = options.sort.descending ? compare(right, left) : compare(left, right)

      return order === 0 ? left.page.name.localeCompare(right.page.name) : order
    })
}

const two = (n: number) => String(n).padStart(2, "0")

export const timestamp = (millis: number | null) => {
  if (millis === null) {
    return ""
  }

  const at = new Date(millis)

  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
}

const hidden = new Set(["title", "filters", "favorite", "id", "collapsed", "icon", "public"])

export const isHiddenPageProp = (key: string) =>
  hidden.has(key.toLowerCase()) || key.startsWith("logseq.")

export const visibleProps = (props: Page["props"]): ReadonlyArray<readonly [string, string]> =>
  Object.entries(props).filter(([key]) => !isHiddenPageProp(key))

export const listValues = (value: string) =>
  value
    .split(",")
    .map((part) =>
      part
        .trim()
        .replace(/^#?\[\[(.*)\]\]$/u, "$1")
        .replace(/^#/u, ""),
    )
    .filter((part) => part !== "")

export const dayOf = (date: Date) =>
  date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate()
