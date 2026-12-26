import { logseq } from "@seqno/dom"
import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { IconCaretRightFilled, IconFilter, IconFilterFilled } from "@tabler/icons-react"
import { AsyncResult, Atom } from "effect/reactivity"
import { Fragment, useId, useState } from "react"
import type { ReactNode } from "react"
import { normalizePageName } from "@seqno/domain"
import type { Block, BlockId, Page, PageId } from "@seqno/domain"
import { clickOnEnter, Outliner, pageTreeAtom } from "@seqno/outliner"
import type { Reference } from "@seqno/rpc"
import { allPages, assetResolver, dispatch } from "../../atoms.ts"
import { EditorSlot } from "../EditorSlot.tsx"
import { blockMenu } from "../shell/BlockMenu.tsx"
import { IconButton } from "../shell/IconButton.tsx"
import { vimMode } from "../shell/state.ts"
import { linkedReferences, nameReferences, unlinkedReferences } from "./atoms.ts"
import { markMentions, wordsOf } from "./mentions.ts"
import { crumbLabel, groupByPage, listValues, outermost, trailOf } from "./model.ts"
import type { ReferenceGroup } from "./model.ts"
import { useNavigateTo } from "./navigation.ts"
import { PageLink } from "./PageLink.tsx"
import { filterReferences, readFilters, referencePaths, writeFilters } from "./reference-filters.ts"
import type { ReferenceFilters } from "./reference-filters.ts"
import { FilterDialog } from "./ReferenceFilters.tsx"

const Fold = ({ open, onToggle }: { readonly open: boolean; readonly onToggle: () => void }) => (
  <button
    type="button"
    {...logseq("seqno-fold")}
    data-open={open}
    tabIndex={-1}
    aria-hidden
    onClick={onToggle}
  >
    <span {...logseq("seqno-arrow", !open)}>
      <IconCaretRightFilled size={16} />
    </span>
  </button>
)

const Crumbs = ({
  pageId,
  trail,
}: {
  readonly pageId: PageId
  readonly trail: readonly Block[]
}) => {
  const navigateTo = useNavigateTo()

  return trail.length === 0 ? null : (
    <nav {...logseq("seqno-reference-crumbs")} aria-label="Parent blocks">
      {trail.map((parent, at) => (
        <Fragment key={parent.id}>
          {at === 0 ? null : (
            <span className="seqno-reference-crumbs-separator" aria-hidden>
              /
            </span>
          )}
          <a
            role="link"
            tabIndex={0}
            onKeyDown={clickOnEnter}
            onClick={(event) => {
              event.preventDefault()
              navigateTo(
                event.shiftKey
                  ? { _tag: "SidebarBlock", blockId: parent.id }
                  : { _tag: "Zoom", pageId, blockId: parent.id },
              )
            }}
          >
            <span {...logseq("seqno-crumb-label")}>{crumbLabel(parent.text)}</span>
          </a>
        </Fragment>
      ))}
    </nav>
  )
}

const ReferenceBlock = ({
  pageId,
  blockId,
  trail,
}: {
  readonly pageId: PageId
  readonly blockId: BlockId
  readonly trail: readonly Block[]
}) => {
  const navigateTo = useNavigateTo()
  const resolveAsset = useAtomValue(assetResolver)
  const openMenu = useAtomSet(blockMenu)
  const vim = useAtomValue(vimMode)

  return (
    <div className="seqno-reference">
      <Crumbs pageId={pageId} trail={trail} />
      <Outliner
        pageId={pageId}
        zoom={blockId}
        onNavigate={navigateTo}
        editor={EditorSlot}
        resolveAsset={resolveAsset}
        onBlockMenu={openMenu}
        vim={vim}
      />
    </div>
  )
}

const Group = ({ group, page }: { readonly group: ReferenceGroup; readonly page: Page }) => {
  const [open, setOpen] = useState(true)

  const blocks = AsyncResult.getOrElse(
    AsyncResult.map(useAtomValue(pageTreeAtom(group.pageId)), (tree) => tree.blocks),
    (): readonly Block[] => [],
  )

  const trail = trailOf(blocks)

  return (
    <section {...logseq("seqno-references-group")} aria-label={page.title}>
      <div {...logseq("seqno-references-head")} data-open={open}>
        <Fold
          open={open}
          onToggle={() => {
            setOpen(!open)
          }}
        />
        <PageLink page={page} className="seqno-references-page" />
      </div>
      {open ? (
        <div className="seqno-references-blocks">
          {outermost(group.blockIds, trail).map((blockId) => (
            <ReferenceBlock
              key={blockId}
              pageId={group.pageId}
              blockId={blockId}
              trail={trail(blockId)}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

const Groups = ({ references }: { readonly references: readonly Reference[] }) => {
  const known = new Map(useAtomValue(allPages).map((page) => [page.id, page]))

  return groupByPage(references).flatMap((group) => {
    const page = known.get(group.pageId)

    return page === undefined ? [] : [<Group key={group.pageId} group={group} page={page} />]
  })
}

const Section = ({
  kind,
  label,
  count,
  initiallyOpen,
  mentions,
  controls,
  children,
}: {
  readonly kind: "linked" | "unlinked"
  readonly label: string
  readonly count: number | string | null
  readonly initiallyOpen: boolean
  readonly mentions?: readonly string[]
  readonly controls?: ReactNode
  readonly children: ReactNode
}) => {
  const [open, setOpen] = useState(initiallyOpen)
  const title = useId()

  const toggle = () => {
    setOpen(!open)
  }

  return (
    <section
      {...logseq("seqno-references", kind)}
      aria-labelledby={title}
      ref={markMentions(mentions ?? [])}
    >
      <div {...logseq("seqno-references-head")} data-open={open}>
        <Fold open={open} onToggle={toggle} />
        <h2 className="seqno-references-title">
          <button id={title} type="button" aria-expanded={open} onClick={toggle}>
            {label}
            {count === null ? null : <span className="seqno-references-count">{count}</span>}
          </button>
        </h2>
        {controls}
      </div>
      {open ? <div {...logseq("seqno-references-body")}>{children}</div> : null}
    </section>
  )
}

const none: readonly Reference[] = []

const pathsOf = Atom.family((references: readonly Reference[]) =>
  Atom.make(
    (get) =>
      new Map(
        groupByPage(references).flatMap(({ pageId, blockIds }) =>
          AsyncResult.getOrElse(
            AsyncResult.map(get(pageTreeAtom(pageId)), (tree) => referencePaths(tree, blockIds)),
            () => [],
          ),
        ),
      ),
  ),
)

const Linked = ({
  references,
  name,
  page,
}: {
  readonly references: readonly Reference[]
  readonly name: string
  readonly page?: Page
}) => {
  const [open, setOpen] = useState(false)
  const [temporary, setTemporary] = useState<ReferenceFilters>(new Map())
  const run = useAtomSet(dispatch)
  const filters = page === undefined ? temporary : readFilters(page.props["filters"])
  const active = filters.size > 0
  const paths = useAtomValue(pathsOf(open || active ? references : none))
  const visible = filterReferences(references, paths, filters)

  const change = (next: ReferenceFilters) => {
    if (page === undefined) {
      setTemporary(next)
    } else {
      run({
        _tag: "SetProperty",
        target: { _tag: "PageTarget", pageId: page.id },
        key: "filters",
        value: writeFilters(next),
      })
    }
  }

  return references.length === 0 && !active ? null : (
    <>
      <Section
        kind="linked"
        label="Linked references"
        count={active ? `${visible.length} of ${references.length}` : references.length}
        initiallyOpen
        controls={
          <IconButton
            label="Filter linked references"
            tooltip={{ label: "Filter linked references" }}
            className="seqno-reference-filter-button"
            aria-haspopup="dialog"
            icon={active ? <IconFilterFilled size={16} /> : <IconFilter size={16} />}
            onClick={() => {
              setOpen(true)
            }}
          />
        }
      >
        <Groups references={visible} />
      </Section>
      {open ? (
        <FilterDialog
          references={visible}
          paths={paths}
          filters={filters}
          omit={[name, ...listValues(page?.props["alias"] ?? "").map(normalizePageName)]}
          onChange={change}
          onClose={() => {
            setOpen(false)
          }}
        />
      ) : null}
    </>
  )
}

const LinkedReferences = ({ page }: { readonly page: Page }) => (
  <Linked
    key={page.id}
    name={page.name}
    page={page}
    references={AsyncResult.getOrElse(useAtomValue(linkedReferences(page.id)), () => none)}
  />
)

export const NameReferences = ({ name }: { readonly name: string }) => (
  <div className="seqno-page-references">
    <div>
      <Linked
        key={name}
        name={name}
        references={AsyncResult.getOrElse(useAtomValue(nameReferences(name)), () => none)}
      />
    </div>
    <div />
  </div>
)

const UnlinkedReferences = ({ page }: { readonly page: Page }) => {
  const references = AsyncResult.getOrElse(useAtomValue(unlinkedReferences(page.id)), () => none)

  return references.length === 0 ? null : (
    <Section
      kind="unlinked"
      label="Unlinked references"
      count={null}
      initiallyOpen={false}
      mentions={wordsOf([page.title, ...listValues(page.props["alias"] ?? "")])}
    >
      <Groups references={references} />
    </Section>
  )
}

export const References = ({
  page,
  unlinked,
}: {
  readonly page: Page
  readonly unlinked: boolean
}) => (
  <div className="seqno-page-references">
    <div>
      <LinkedReferences page={page} />
    </div>
    <div>{unlinked ? <UnlinkedReferences page={page} /> : null}</div>
  </div>
)
