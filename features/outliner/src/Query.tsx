import { logseq } from "@seqno/dom"
import { use, useState } from "react"
import type { ReactNode } from "react"
import { useAtomValue } from "@effect/atom-react"
import {
  IconCaretRightFilled,
  IconChevronRight,
  IconPlus,
  IconSearch,
  IconTable,
} from "@tabler/icons-react"
import { Cause } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { Block, BlockId, Page, PageId } from "@seqno/domain"
import type { PageTree, QueryResult } from "@seqno/rpc"
import { plainText } from "@seqno/syntax"
import { pageTreeAtom, queryAtom } from "./core.ts"
import { Inlines } from "./Inline.tsx"
import {
  clickOnEnter,
  contentOf,
  HostBlock,
  PageDialects,
  RenderContext,
  toPage,
} from "./render.ts"

type Sexp = string | readonly Sexp[]

export type Clause =
  | { readonly _tag: "Chip"; readonly label: string }
  | { readonly _tag: "Group"; readonly op: string; readonly clauses: readonly Clause[] }

const token = /"[^"]*"|\[\[.*?\]\]|[()]|[^\s()"]+/gu

const sexpsOf = (tokens: readonly string[]): readonly Sexp[] => {
  const stack: Sexp[][] = [[]]

  for (const part of tokens) {
    if (part === "(") {
      stack.push([])
    } else if (part === ")" && stack.length > 1) {
      const done = stack.pop() ?? []
      stack.at(-1)?.push(done)
    } else if (part !== ")") {
      stack.at(-1)?.push(part)
    }
  }

  return stack[0] ?? []
}

const unquoted = (atom: string) => atom.replace(/^"(.*)"$/u, "$1")

const isAtom = (sexp: Sexp): sexp is string => typeof sexp === "string"

const written = (sexp: Sexp): string =>
  isAtom(sexp) ? unquoted(sexp) : `(${sexp.map(written).join(" ")})`

const connectives = new Set(["and", "or", "not"])

const chip = (label: string): Clause => ({ _tag: "Chip", label })

const clauseOf = (sexp: Sexp): Clause => {
  if (isAtom(sexp)) {
    return chip(sexp.startsWith('"') ? `search: ${unquoted(sexp)}` : sexp)
  }

  const [head, ...args] = sexp

  if (head === undefined || !isAtom(head) || args.length === 0) {
    return chip(written(sexp))
  }

  if (connectives.has(head)) {
    return { _tag: "Group", op: head.toUpperCase(), clauses: args.map(clauseOf) }
  }

  const values = args.map(written)

  if (head === "property" || head === "page-property") {
    const [key, ...rest] = values

    return chip(rest.length === 0 ? `${key}` : `${key}: ${rest.join(" | ")}`)
  }

  if (head === "page-tags") {
    return chip(values.map((tag) => `#${tag}`).join(" "))
  }

  if (head === "between") {
    return chip(`between: ${values.join(" ~ ")}`)
  }

  return chip(`${head}: ${values.join(" | ")}`)
}

export const queryClauses = (query: string): readonly Clause[] =>
  sexpsOf(query.match(token) ?? []).map(clauseOf)

const ClauseView = ({ clause }: { readonly clause: Clause }): ReactNode =>
  clause._tag === "Chip" ? (
    <span {...logseq("seqno-query-clause")}>{clause.label}</span>
  ) : (
    <span className="seqno-query-group-clause">
      <span className="seqno-query-bracket" aria-hidden>
        (
      </span>
      <span className="seqno-query-op">{clause.op}</span>
      {clause.clauses.map((inner, at) => (
        <ClauseView key={at} clause={inner} />
      ))}
      <span className="seqno-query-bracket" aria-hidden>
        )
      </span>
    </span>
  )

const stop = (event: { stopPropagation: () => void }) => {
  event.stopPropagation()
}

const results = (count: number) => `${count} ${count === 1 ? "result" : "results"}`

const PageName = ({ page }: { readonly page: Pick<Page, "name" | "title"> }) => {
  const renderer = use(RenderContext)

  return (
    <a
      role="link"
      tabIndex={0}
      className="seqno-query-page"
      onClick={toPage(renderer.navigate, page.name)}
      onKeyDown={clickOnEnter}
    >
      {page.title}
    </a>
  )
}

const trailOf = (byId: ReadonlyMap<string, Block>, block: Block): readonly Block[] => {
  const trail: Block[] = []
  let parent = block.parentId === null ? undefined : byId.get(block.parentId)

  while (parent !== undefined) {
    trail.unshift(parent)
    parent = parent.parentId === null ? undefined : byId.get(parent.parentId)
  }

  return trail
}

const Crumbs = ({ trail }: { readonly trail: readonly Block[] }) => {
  const renderer = use(RenderContext)
  const dialectOf = use(PageDialects)

  return trail.length === 0 ? null : (
    <nav className="seqno-query-crumbs" aria-label="Parent blocks">
      {trail.map((parent) => (
        <span key={parent.id} className="seqno-query-crumb">
          <IconChevronRight size={18} stroke={2} aria-hidden />
          <a
            role="link"
            tabIndex={0}
            onKeyDown={clickOnEnter}
            onClick={(event) => {
              event.preventDefault()
              renderer.navigate(
                event.shiftKey
                  ? { _tag: "SidebarBlock", blockId: parent.id }
                  : { _tag: "Zoom", pageId: parent.pageId, blockId: parent.id },
              )
            }}
          >
            {plainText(contentOf(parent.text, dialectOf(parent.pageId)).title ?? [])}
          </a>
        </span>
      ))}
    </nav>
  )
}

const indexed = new WeakMap<PageTree, ReadonlyMap<BlockId, Block>>()

const blocksOf = (tree: PageTree) => {
  const found = indexed.get(tree)

  if (found !== undefined) {
    return found
  }

  const blocks = new Map(tree.blocks.map((block) => [block.id, block]))
  indexed.set(tree, blocks)

  return blocks
}

const PageGroup = ({
  pageId,
  blocks,
}: {
  readonly pageId: PageId
  readonly blocks: readonly Block[]
}) => {
  const renderer = use(RenderContext)
  const Embed = renderer.Embed
  const [folded, setFolded] = useState(false)
  const tree = AsyncResult.getOrElse(useAtomValue(pageTreeAtom(pageId)), () => null)

  if (tree === null) {
    return null
  }

  const chosen = new Set(blocks.map((block) => block.id))
  const byId = blocksOf(tree)
  const siblings = new Map<string, { trail: readonly Block[]; blocks: Block[] }>()

  for (const result of blocks) {
    const block = byId.get(result.id) ?? result
    const trail = trailOf(byId, block)

    if (trail.some((parent) => chosen.has(parent.id))) {
      continue
    }

    const key = block.parentId ?? ""
    const group = siblings.get(key) ?? { trail, blocks: [] }
    group.blocks.push(block)
    siblings.set(key, group)
  }

  return (
    <section className="seqno-query-group" aria-label={tree.page.title}>
      <div className="seqno-query-group-head">
        <button
          type="button"
          className="seqno-toggle"
          aria-label={folded ? "Expand" : "Collapse"}
          aria-expanded={!folded}
          data-expanded={!folded}
          onClick={() => {
            setFolded(!folded)
          }}
        >
          <IconCaretRightFilled size={16} aria-hidden />
        </button>
        <PageName page={tree.page} />
      </div>
      {folded
        ? null
        : [...siblings].map(([key, { trail, blocks: shown }]) => (
            <div key={key} className="seqno-query-block">
              <Crumbs trail={trail} />
              {shown.map((block) => (
                <Embed key={block.id} target={{ _tag: "Block", blockId: block.id }} bare />
              ))}
            </div>
          ))}
    </section>
  )
}

const BlockRow = ({ block }: { readonly block: Block }) => {
  const dialect = use(PageDialects)(block.pageId)
  const tree = AsyncResult.getOrElse(useAtomValue(pageTreeAtom(block.pageId)), () => null)
  const current = tree === null ? block : (blocksOf(tree).get(block.id) ?? block)

  return (
    <tr>
      <td>
        <Inlines nodes={contentOf(current.text, dialect).title ?? []} />
      </td>
      <td>{tree === null ? null : <PageName page={tree.page} />}</td>
    </tr>
  )
}

const Table = ({
  head,
  children,
}: {
  readonly head: readonly string[]
  readonly children: ReactNode
}) => (
  <table {...logseq("seqno-query-table")}>
    <thead>
      <tr>
        {head.map((name) => (
          <th key={name}>{name}</th>
        ))}
      </tr>
    </thead>
    <tbody>{children}</tbody>
  </table>
)

const byPage = (blocks: readonly Block[]) => {
  const groups = new Map<PageId, Block[]>()

  for (const block of blocks) {
    groups.set(block.pageId, [...(groups.get(block.pageId) ?? []), block])
  }

  return [...groups]
}

export const BlockGroups = ({ blocks }: { readonly blocks: readonly Block[] }) => (
  <div className="seqno-query-groups">
    {byPage(blocks).map(([pageId, onPage]) => (
      <PageGroup key={pageId} pageId={pageId} blocks={onPage} />
    ))}
  </div>
)

const withoutHost = (result: QueryResult, host: BlockId | null): QueryResult =>
  result._tag === "BlockRows" && host !== null
    ? { _tag: "BlockRows", blocks: result.blocks.filter((block) => block.id !== host) }
    : result

const countOf = (result: QueryResult) =>
  result._tag === "BlockRows" ? result.blocks.length : result.pages.length

const Results = ({ result, table }: { readonly result: QueryResult; readonly table: boolean }) => {
  if (countOf(result) === 0) {
    return <div className="seqno-query-empty">No matched result</div>
  }

  if (result._tag === "PageRows") {
    return (
      <Table head={["page"]}>
        {result.pages.map((page) => (
          <tr key={page.id}>
            <td>
              <PageName page={page} />
            </td>
          </tr>
        ))}
      </Table>
    )
  }

  return table ? (
    <Table head={["block", "page"]}>
      {result.blocks.map((block) => (
        <BlockRow key={block.id} block={block} />
      ))}
    </Table>
  ) : (
    <BlockGroups blocks={result.blocks} />
  )
}

const hasReason = (error: unknown): error is { readonly reason: unknown } =>
  typeof error === "object" && error !== null && "reason" in error

const problemOf = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause)

  return hasReason(error) ? String(error.reason) : "This query could not run"
}

const Outcome = ({
  watched,
  table,
}: {
  readonly watched: AsyncResult.AsyncResult<QueryResult, unknown>
  readonly table: boolean
}) =>
  AsyncResult.match(watched, {
    onInitial: () => null,
    onFailure: ({ cause }) => (
      <div className="seqno-query-empty" role="alert">
        {problemOf(cause)}
      </div>
    ),
    onSuccess: ({ value }) => <Results result={value} table={table} />,
  })

export const QueryView = ({ query }: { readonly query: string }) => {
  const [table, setTable] = useState(false)
  const host = use(HostBlock)

  const watched = AsyncResult.map(useAtomValue(queryAtom(query)), (found) =>
    withoutHost(found, host),
  )

  const clauses = queryClauses(query)
  const result = AsyncResult.getOrElse(watched, () => null)
  const count = result === null ? 0 : countOf(result)

  return (
    <section {...logseq("seqno-query")} aria-label="Live query">
      <div {...logseq("seqno-query-head")}>
        <span {...logseq("seqno-query-title")}>
          <IconSearch size={14} stroke={2} aria-hidden />
          <span>{result?._tag === "PageRows" ? "Live query for pages" : "Live query"}</span>
        </span>
        <span className="seqno-query-actions">
          {count === 0 ? null : <span {...logseq("seqno-query-count")}>{results(count)}</span>}
          <button
            type="button"
            className="seqno-query-action"
            aria-label="Show as a table"
            aria-pressed={table}
            onClick={(event) => {
              event.stopPropagation()
              setTable(!table)
            }}
          >
            <IconTable size={18} stroke={2} aria-hidden />
          </button>
        </span>
      </div>
      <div {...logseq("seqno-query-builder")}>
        {clauses.map((clause, at) => (
          <ClauseView key={at} clause={clause} />
        ))}
        <button type="button" {...logseq("seqno-query-add")} aria-label="Edit the query">
          <IconPlus size={18} stroke={2} aria-hidden />
        </button>
      </div>
      {query === "" ? null : (
        <div
          {...logseq("seqno-query-results")}
          role="presentation"
          onClick={stop}
          onDragOver={stop}
          onDrop={stop}
          onKeyDown={stop}
        >
          <Outcome watched={watched} table={table} />
        </div>
      )}
    </section>
  )
}
