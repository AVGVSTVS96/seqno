import { useAtomValue } from "@effect/atom-react"
import { IconFilter, IconX } from "@tabler/icons-react"
import { useId, useState } from "react"
import { logseq } from "@seqno/dom"
import type { BlockId } from "@seqno/domain"
import type { Reference } from "@seqno/rpc"
import { IconButton } from "../shell/IconButton.tsx"
import { closeDialogOf, Dialog } from "../shell/popover.tsx"
import { pageNames } from "./atoms.ts"
import { filterChoices } from "./reference-filters.ts"
import type { ReferenceFilters } from "./reference-filters.ts"

export const FilterDialog = ({
  references,
  paths,
  filters,
  omit,
  onChange,
  onClose,
}: {
  readonly references: readonly Reference[]
  readonly paths: ReadonlyMap<BlockId, ReadonlySet<string>>
  readonly filters: ReferenceFilters
  readonly omit: readonly string[]
  readonly onChange: (next: ReferenceFilters) => void
  readonly onClose: () => void
}) => {
  const [search, setSearch] = useState("")
  const titles = new Map(useAtomValue(pageNames).map((page) => [page.name, page.title]))
  const choices = filterChoices(references, paths, titles, new Set([...omit, ...filters.keys()]))
  const matches = choices.filter(({ name }) => name.includes(search.trim().toLowerCase()))

  const toggle = (name: string, include: boolean) => {
    const next = new Map(filters)

    if (!next.delete(name)) {
      next.set(name, include)
    }

    onChange(next)
  }

  return (
    <Dialog
      id={useId()}
      label="Filter linked references"
      className="seqno-reference-dialog"
      onClose={onClose}
      ref={(dialog) => {
        if (dialog !== null && !dialog.open) {
          dialog.showModal()
          dialog.querySelector("input")?.focus()
        }
      }}
    >
      <div {...logseq("seqno-reference-filters")}>
        <h2 className="confirm-title">
          <IconFilter size={18} aria-hidden />
          Filter linked references
          <IconButton
            label="Close"
            icon={<IconX size={16} />}
            onClick={(event) => closeDialogOf(event.currentTarget)}
          />
        </h2>
        <p>Click a page to include it. Shift-click to exclude it.</p>
        {[true, false].map((include) => {
          const selected = [...filters].filter(([, value]) => value === include)

          return selected.length === 0 ? null : (
            <div key={String(include)} className="seqno-reference-options">
              {include ? "Includes" : "Excludes"}
              {selected.map(([name]) => (
                <button
                  key={name}
                  type="button"
                  className="button-secondary"
                  aria-label={`Remove ${titles.get(name) ?? name}`}
                  onClick={() => {
                    toggle(name, include)
                  }}
                >
                  {titles.get(name) ?? name} <IconX size={12} aria-hidden />
                </button>
              ))}
            </div>
          )
        })}
        <input
          type="search"
          aria-label="Search references"
          placeholder="Search pages and tags"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
          }}
        />
        <div className="seqno-reference-options">
          {matches.length === 0 ? <p>No matching pages</p> : null}
          {matches.map(({ name, count, title }) => (
            <button
              key={name}
              type="button"
              className="button-outline"
              onClick={(event) => {
                toggle(name, !event.shiftKey)
              }}
            >
              {title} <sup>{count}</sup>
            </button>
          ))}
        </div>
        <div className="confirm-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={filters.size === 0}
            onClick={() => {
              onChange(new Map())
            }}
          >
            Clear filters
          </button>
          <button
            type="button"
            className="button-primary"
            onClick={(event) => closeDialogOf(event.currentTarget)}
          >
            Done
          </button>
        </div>
      </div>
    </Dialog>
  )
}
