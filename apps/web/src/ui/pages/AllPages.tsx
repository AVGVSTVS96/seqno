import { logseq } from "@seqno/dom"
import { useAtom, useAtomValue } from "@effect/atom-react"
import {
  IconArrowDown,
  IconArrowsSort,
  IconArrowUp,
  IconCalendar,
  IconCalendarOff,
  IconFilter,
  IconList,
  IconSearch,
  IconTable,
  IconX,
} from "@tabler/icons-react"
import { AsyncResult } from "effect/reactivity"
import { useId, useState } from "react"
import { normalizePageName } from "@seqno/domain"
import type { Page } from "@seqno/domain"
import { useVirtualList } from "@seqno/outliner"
import type { PageStat } from "@seqno/rpc"
import { allPages, favorites } from "../../atoms.ts"
import { PagesStyle } from "../PageView.tsx"
import { Menu, MenuItem, usePopover } from "../shell/popover.tsx"
import { allPagesJournals, allPagesList, allPagesSort, pageStats, referencedOnly } from "./atoms.ts"
import { listValues, pageRows, pageTags, timestamp, visibleRows } from "./model.ts"
import type { PageFilters, PageRow, SortColumn, TableSort } from "./model.ts"
import { PageLink } from "./PageLink.tsx"

const columns: ReadonlyArray<readonly [SortColumn | "tags", string]> = [
  ["title", "Page name"],
  ["backlinks", "Backlinks"],
  ["tags", "Tags"],
  ["created", "Created At"],
  ["updated", "Updated At"],
]

const noStats: readonly PageStat[] = []

const estimateRow = () => 33

const Gap = ({ height }: { readonly height: number }) => (
  <tr className="seqno-table-gap" aria-hidden style={{ height }}>
    <td colSpan={columns.length + 2} aria-hidden />
  </tr>
)

const Search = ({
  text,
  onText,
}: {
  readonly text: string | null
  readonly onText: (text: string | null) => void
}) =>
  text === null ? (
    <button
      type="button"
      className="seqno-view-action"
      aria-label="Search pages"
      onClick={() => {
        onText("")
      }}
    >
      <IconSearch size={18} aria-hidden />
    </button>
  ) : (
    <div {...logseq("seqno-view-filter")}>
      <input
        {...logseq("seqno-view-filter-input")}
        type="search"
        aria-label="Search pages"
        placeholder="Type to search"
        value={text}
        autoFocus
        onChange={(event) => {
          onText(event.currentTarget.value)
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault()
            onText(null)
          }
        }}
      />
      <button
        type="button"
        className="seqno-view-action"
        aria-label="Close search"
        onClick={() => {
          onText(null)
        }}
      >
        <IconX size={18} aria-hidden />
      </button>
    </div>
  )

const defaults: PageFilters = { source: "all", backlinks: "all", tag: "" }

const sources = {
  all: "All pages",
  created: "Created pages",
  referenced: "Referenced only",
  favorites: "Favorites",
}

const Filters = ({
  id,
  pages,
  filters,
  onChange,
}: {
  readonly id: string
  readonly pages: readonly Page[]
  readonly filters: PageFilters
  readonly onChange: (value: PageFilters) => void
}) => {
  const tags = pageTags(pages)

  return (
    <div className="seqno-page-filters" id={id}>
      <select
        aria-label="Page source"
        value={filters.source}
        onChange={(event) => {
          const source = event.currentTarget.value

          if (
            source === "all" ||
            source === "created" ||
            source === "referenced" ||
            source === "favorites"
          ) {
            onChange({ ...filters, source })
          }
        }}
      >
        {Object.entries(sources).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="Backlinks"
        value={filters.backlinks}
        onChange={(event) => {
          const backlinks = event.currentTarget.value

          if (backlinks === "all" || backlinks === "with" || backlinks === "without") {
            onChange({ ...filters, backlinks })
          }
        }}
      >
        <option value="all">Any backlink count</option>
        <option value="with">With backlinks</option>
        <option value="without">Without backlinks</option>
      </select>
      <select
        aria-label="Page tag"
        value={filters.tag}
        onChange={(event) => {
          onChange({ ...filters, tag: event.currentTarget.value })
        }}
      >
        <option value="">All tags</option>
        {filters.tag !== "" && !tags.some(([name]) => name === filters.tag) ? (
          <option value={filters.tag}>#{filters.tag}</option>
        ) : null}
        {tags.map(([name, title]) => (
          <option key={name} value={name}>
            #{title}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => {
          onChange(defaults)
        }}
      >
        Clear filters
      </button>
    </div>
  )
}

const Sort = ({
  sort,
  onSort,
}: {
  readonly sort: TableSort
  readonly onSort: (column: SortColumn) => void
}) => {
  const handle = usePopover({ kind: "menu", placement: { align: "end", gap: 4, inset: 4 } })

  return (
    <>
      <button
        {...handle.trigger}
        type="button"
        className="seqno-view-action"
        aria-label="Sort pages"
        title="Sort pages"
      >
        <IconArrowsSort size={18} aria-hidden />
      </button>
      <Menu handle={handle} label="Sort pages">
        {columns.map(([column, label]) =>
          column === "tags" ? null : (
            <MenuItem
              key={column}
              checked={sort.column === column}
              onSelect={() => {
                onSort(column)
              }}
              hint={
                sort.column === column ? (
                  sort.descending ? (
                    <IconArrowDown size={16} aria-label="Descending" />
                  ) : (
                    <IconArrowUp size={16} aria-label="Ascending" />
                  )
                ) : null
              }
            >
              {label}
            </MenuItem>
          ),
        )}
      </Menu>
    </>
  )
}

const useRows = (rows: readonly PageRow[], id: string) =>
  useVirtualList({
    id,
    windowed: true,
    count: rows.length,
    estimate: estimateRow,
    key: (index) => rows[index]?.page.name ?? index,
    overscan: 20,
  })

const PageList = ({ rows }: { readonly rows: readonly PageRow[] }) => {
  const { placed, trailing, attach, measure } = useRows(rows, "all-pages-list")

  return (
    <ul ref={attach} aria-label="All pages" className="seqno-page-list">
      {placed.map(({ index, gap }) => {
        const row = rows[index]

        return row === undefined ? null : (
          <li key={row.page.name} data-index={index} ref={measure} style={{ marginTop: gap }}>
            <PageLink page={row.page} className="seqno-table-page" />
            <span title="Backlinks" aria-label={`${row.backlinks} backlinks`}>
              {row.backlinks}
            </span>
          </li>
        )
      })}
      {trailing === 0 ? null : <li aria-hidden style={{ height: trailing }} />}
    </ul>
  )
}

const PageRows = ({ rows }: { readonly rows: readonly PageRow[] }) => {
  const { placed, trailing, attach, measure } = useRows(rows, "all-pages")

  return (
    <tbody ref={attach}>
      {placed.flatMap(({ index, gap }) => {
        const row = rows[index]

        if (row === undefined) {
          return []
        }

        const { page, backlinks, created, updated } = row

        const shown = (
          <tr key={page.name} ref={measure} data-index={index}>
            <td className="seqno-table-gutter" aria-hidden />
            <td>
              <PageLink page={page} className="seqno-table-page" />
            </td>
            <td>{backlinks}</td>
            <td>
              {listValues(page.props["tags"] ?? "").map((tag) => (
                <PageLink
                  key={tag}
                  page={{ name: normalizePageName(tag), title: tag }}
                  className="seqno-table-tag"
                >
                  #{tag}
                </PageLink>
              ))}
            </td>
            <td>{timestamp(created)}</td>
            <td>{timestamp(updated)}</td>
            <td className="seqno-table-rest" aria-hidden />
          </tr>
        )

        return gap === 0 ? [shown] : [<Gap key={`gap-${page.name}`} height={gap} />, shown]
      })}
      {trailing === 0 ? null : <Gap key="gap-end" height={trailing} />}
    </tbody>
  )
}

export const AllPages = () => {
  const everyPage = useAtomValue(allPages)
  const stats = AsyncResult.getOrElse(useAtomValue(pageStats), () => noStats)
  const [sort, setSort] = useAtom(allPagesSort)
  const [journals, setJournals] = useAtom(allPagesJournals)
  const [list, setList] = useAtom(allPagesList)
  const [filter, setFilter] = useState<string | null>(null)
  const [filters, setFilters] = useState(defaults)
  const [expanded, setExpanded] = useState(false)
  const filtersId = useId()
  const filtered = filters.tag !== "" || filters.source !== "all" || filters.backlinks !== "all"
  const referenced = useAtomValue(referencedOnly)
  const starred = useAtomValue(favorites)

  const pages = { all: everyPage, created: everyPage, referenced: [], favorites: starred }[
    filters.source
  ]

  const links = filters.source === "all" || filters.source === "referenced" ? referenced : []

  const rows = visibleRows(pageRows(pages, stats, links), {
    sort,
    filter: filter ?? "",
    journals,
    tag: filters.tag,
    backlinks: filters.backlinks,
  })

  const sortBy = (column: SortColumn) => {
    setSort({
      column,
      descending: sort.column === column ? !sort.descending : column !== "title",
    })
  }

  return (
    <div {...logseq("seqno-all-pages")}>
      <PagesStyle />
      <div className="seqno-view-head">
        <h1 className="seqno-view-title">
          {list ? <IconList size={15} aria-hidden /> : <IconTable size={15} aria-hidden />}
          {filters.source === "all" ? "All" : sources[filters.source]}
          <span className="seqno-view-count" aria-live="polite">
            {rows.length}
          </span>
        </h1>
        <div {...logseq("seqno-view-actions")}>
          <button
            type="button"
            className="seqno-view-action"
            aria-label="Filter pages"
            title="Filter pages"
            aria-expanded={expanded}
            aria-controls={expanded ? filtersId : undefined}
            data-active={filtered}
            onClick={() => {
              setExpanded(!expanded)
            }}
          >
            <IconFilter size={18} aria-hidden />
          </button>
          <Sort sort={sort} onSort={sortBy} />
          <Search text={filter} onText={setFilter} />
          <button
            type="button"
            className="seqno-view-action"
            aria-label={list ? "Table view" : "List view"}
            title={list ? "Table view" : "List view"}
            onClick={() => {
              setList(!list)
            }}
          >
            {list ? <IconTable size={18} aria-hidden /> : <IconList size={18} aria-hidden />}
          </button>
          <button
            type="button"
            className="seqno-view-action"
            aria-label="Include journals"
            title={journals ? "Hide journals" : "Show journals"}
            aria-pressed={journals}
            onClick={() => {
              setJournals(!journals)
            }}
          >
            {journals ? (
              <IconCalendar size={18} aria-hidden />
            ) : (
              <IconCalendarOff size={18} aria-hidden />
            )}
          </button>
        </div>
      </div>
      {expanded ? (
        <Filters id={filtersId} pages={everyPage} filters={filters} onChange={setFilters} />
      ) : null}
      {rows.length === 0 && (filtered || (filter ?? "") !== "" || !journals) ? (
        <div className="seqno-page-empty">
          No matching pages
          <button
            type="button"
            onClick={() => {
              setFilters(defaults)
              setFilter(null)
              setJournals(true)
            }}
          >
            Show all pages
          </button>
        </div>
      ) : list ? (
        <PageList rows={rows} />
      ) : (
        <div className="seqno-table-scroll">
          <table {...logseq("seqno-table")} aria-label="All pages">
            <thead>
              <tr>
                <th className="seqno-table-gutter" aria-hidden />
                {columns.map(([column, label]) => (
                  <th
                    key={column}
                    scope="col"
                    data-column={column}
                    aria-sort={
                      sort.column === column
                        ? sort.descending
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                  >
                    {column === "tags" ? (
                      <span className="seqno-table-label">{label}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          sortBy(column)
                        }}
                      >
                        {label}
                        {sort.column === column ? (
                          sort.descending ? (
                            <IconArrowDown size={18} aria-hidden />
                          ) : (
                            <IconArrowUp size={18} aria-hidden />
                          )
                        ) : null}
                      </button>
                    )}
                  </th>
                ))}
                <th className="seqno-table-rest" aria-hidden />
              </tr>
            </thead>
            <PageRows rows={rows} />
          </table>
        </div>
      )}
    </div>
  )
}
