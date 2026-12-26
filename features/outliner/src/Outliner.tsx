import { logseq, names } from "@seqno/dom"
import type { CodeStyle } from "@seqno/dom"
import { use, useContext, useRef, useState } from "react"
import type {
  ComponentType,
  ClipboardEvent,
  DragEvent,
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from "react"
import { RegistryContext, useAtom, useAtomSet, useAtomValue } from "@effect/atom-react"
import { Exit, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { isBlockRefTo, isWhiteboard } from "@seqno/domain"
import type { Block, BlockId, Command, GraphEvent, Page, PageId } from "@seqno/domain"
import type { PageTree } from "@seqno/rpc"
import { pastedBlocks, plainText, propertyValue, setMarker } from "@seqno/syntax"
import type { Inline, Marker } from "@seqno/syntax"
import { BlockView } from "./BlockView.tsx"
import { caretFromPoint, hasTextSelection } from "./caret.ts"
import {
  blockAtom,
  blockRefCountsAtom,
  blockRegister,
  dispatchAllAtom,
  dispatchAtom,
  editRequest,
  pageNamedAtom,
  pageTreeAtom,
} from "./core.ts"
import { moveCommand } from "./drop.ts"
import type { DropTarget } from "./drop.ts"
import { historyFocus, historyStep } from "./history.ts"
import type { Editing, HistoryStep } from "./history.ts"
import { Inlines } from "./Inline.tsx"
import { layOut, orderListKey } from "./layout.ts"
import type { Navigate, OpenBlockMenu } from "./navigation.ts"
import { BlockRefs } from "./BlockRefs.tsx"
import { PlainTextEditor } from "./PlainTextEditor.tsx"
import { isMoveChord } from "./platform.ts"
import { QueryView } from "./Query.tsx"
import {
  AssetActions,
  BoardSlot,
  clickOnEnter,
  contentOf,
  DocumentMode,
  HostBlock,
  RenderContext,
  PropertySettings,
  PageDialects,
} from "./render.ts"
import type { EmbedTarget, Renderer } from "./render.ts"
import { RowView } from "./Row.tsx"
import type { RowActions } from "./Row.tsx"
import { highlights, selectedRange } from "./selection.ts"
import type { Selection } from "./selection.ts"
import { SelectionToolbar } from "./SelectionToolbar.tsx"
import { EditorIntent } from "./slot.ts"
import type { EditorSlotProps } from "./slot.ts"
import { nextMarker } from "./tasks.ts"
import { topLevel } from "./tree.ts"
import type { Outline, Row } from "./tree.ts"
import { useHeldHeight, useVirtualList } from "./virtual.tsx"
import { BlockKey, readBlockKey } from "./vim.ts"
import styles from "./outliner.css?inline"

export interface OutlinerProps {
  readonly pageId: PageId
  readonly zoom: BlockId | null
  readonly onNavigate: Navigate
  readonly editor?: ComponentType<EditorSlotProps>
  readonly embedded?: boolean
  readonly takesEdits?: boolean
  readonly addable?: boolean
  readonly windowed?: boolean
  readonly resolveAsset?: (path: string) => string | undefined
  readonly onBlockMenu?: OpenBlockMenu
  readonly vim?: boolean
  readonly readOnly?: boolean
  readonly codeStyle?: CodeStyle
}

const afterAnchor = <const C extends Command>(command: C, after: BlockId | undefined) =>
  after === undefined ? command : { ...command, after }

const listId = (pageId: PageId, zoom: BlockId | null) => `${pageId} ${zoom ?? ""}`

const carriesFiles = (transfer: DataTransfer) =>
  transfer.types.includes("Files") && !transfer.types.includes("text/plain")

export const Outliner = (props: OutlinerProps) => {
  const held = useHeldHeight(listId(props.pageId, props.zoom), props.windowed ?? false)

  return AsyncResult.match(useAtomValue(pageTreeAtom(props.pageId)), {
    onInitial: () => (
      <output className="seqno-outliner-status" style={{ minHeight: held }}>
        Loading page
      </output>
    ),
    onFailure: () => (
      <div className="seqno-outliner-status" role="alert">
        This page could not be loaded.{" "}
        <a
          role="link"
          tabIndex={0}
          onClick={() => {
            props.onNavigate({ _tag: "Journals" })
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              props.onNavigate({ _tag: "Journals" })
            }
          }}
        >
          Go to journals
        </a>
      </div>
    ),
    onSuccess: ({ value }) => <OutlineView tree={value} {...props} />,
  })
}

const noCounts: Readonly<Record<string, number>> = {}

const createdBlock = (events: readonly GraphEvent[], except: BlockId) =>
  events.flatMap((event) =>
    event._tag === "BlockUpserted" && event.block.id !== except ? [event.block.id] : [],
  )[0]

const nonEmpty = <A,>(items: readonly A[]): readonly [A, ...A[]] | null => {
  const [first, ...rest] = items

  return first === undefined ? null : [first, ...rest]
}

const labelOf = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) =>
      node._tag === "PageRef"
        ? node.name
        : node._tag === "Bold" ||
            node._tag === "Italic" ||
            node._tag === "Strike" ||
            node._tag === "Highlight"
          ? labelOf(node.children)
          : plainText([node]),
    )
    .join("")

const markdownOf = (view: Outline, block: Block, level: number): string => {
  const pad = "\t".repeat(level)
  const own = `${pad}- ${block.text.replaceAll("\n", `\n${pad}  `)}`

  return [own, ...view.children(block.id).map((child) => markdownOf(view, child, level + 1))].join(
    "\n",
  )
}

const Breadcrumbs = ({
  title,
  trail,
  onNavigate,
  pageId,
}: {
  readonly title: string
  readonly trail: readonly Block[]
  readonly onNavigate: Navigate
  readonly pageId: PageId
}) => {
  const dialectOf = use(PageDialects)

  const go = (blockId: BlockId | null) => (event: MouseEvent) => {
    event.preventDefault()
    onNavigate(
      event.shiftKey && blockId !== null
        ? { _tag: "SidebarBlock", blockId }
        : { _tag: "Zoom", pageId, blockId },
    )
  }

  return (
    <nav {...logseq("seqno-crumbs")} aria-label="Breadcrumbs">
      <a role="link" tabIndex={0} onKeyDown={clickOnEnter} onClick={go(null)}>
        {title}
      </a>
      {trail.map((block) => (
        <span key={block.id} className="seqno-crumb">
          <span className="seqno-crumb-sep" aria-hidden>
            /
          </span>
          <a role="link" tabIndex={0} onKeyDown={clickOnEnter} onClick={go(block.id)}>
            <span {...logseq("seqno-crumb-label")}>
              {labelOf(contentOf(block.text, dialectOf(block.pageId)).title ?? [])}
            </span>
          </a>
        </span>
      ))}
    </nav>
  )
}

const AddBlock = ({
  className,
  label,
  onAdd,
}: {
  readonly className: string
  readonly label: string
  readonly onAdd: () => void
}) => (
  <button
    type="button"
    className={names(className, logseq("seqno-add-block").className)}
    aria-label={label}
    onClick={onAdd}
  >
    <span className="seqno-control">
      <span className="seqno-toggle-space" />
      <span className={names("seqno-bullet", logseq("seqno-add-block-link").className)}>
        <span className="seqno-dot" />
      </span>
    </span>
  </button>
)

const Gap = ({ height }: { readonly height: number }) => (
  <div className="seqno-gap" aria-hidden style={{ height }} />
)

const stopEvent = (event: { stopPropagation: () => void }) => {
  event.stopPropagation()
}

const Embed = ({
  kind,
  children,
}: {
  readonly kind: "block" | "page"
  readonly children: ReactNode
}) => (
  <div
    {...logseq("seqno-embed", kind)}
    role="presentation"
    onClick={stopEvent}
    onDragOver={stopEvent}
    onDrop={stopEvent}
    onKeyDown={stopEvent}
  >
    {children}
  </div>
)

const useEmbedProps = () => {
  const renderer = use(RenderContext)

  return {
    onNavigate: renderer.navigate,
    editor: renderer.editor,
    resolveAsset: renderer.resolveAsset,
    vim: renderer.vim,
  }
}

const BlockEmbed = ({ blockId, bare }: { readonly blockId: BlockId; readonly bare: boolean }) => {
  const props = useEmbedProps()

  return AsyncResult.match(useAtomValue(blockAtom(blockId)), {
    onInitial: () => (bare ? null : <Embed kind="block">{null}</Embed>),
    onFailure: () => <span className="seqno-blockref is-missing">(({blockId}))</span>,
    onSuccess: ({ value }) => {
      const embedded = <Outliner {...props} pageId={value.pageId} zoom={value.id} embedded />

      return bare ? embedded : <Embed kind="block">{embedded}</Embed>
    },
  })
}

const PageEmbed = ({ name, bare }: { readonly name: string; readonly bare: boolean }) => {
  const props = useEmbedProps()
  const boards = use(BoardSlot)

  const body = (page: Page) =>
    boards !== null && isWhiteboard(page) ? (
      <boards.Board pageId={page.id} />
    ) : (
      <Outliner {...props} pageId={page.id} zoom={null} embedded />
    )

  return AsyncResult.match(useAtomValue(pageNamedAtom(name)), {
    onInitial: () => (bare ? null : <Embed kind="page">{null}</Embed>),
    onFailure: () => <span className="seqno-macro">{`{{embed [[${name}]]}}`}</span>,
    onSuccess: ({ value }) =>
      value === undefined ? (
        <span className="seqno-macro">{`{{embed [[${name}]]}}`}</span>
      ) : bare ? (
        body(value)
      ) : (
        <Embed kind="page">
          <a
            role="link"
            tabIndex={0}
            onKeyDown={clickOnEnter}
            {...logseq("seqno-embed-title")}
            onClick={(event) => {
              event.preventDefault()
              props.onNavigate(
                event.shiftKey
                  ? { _tag: "SidebarPage", name: value.name }
                  : { _tag: "Page", name: value.name },
              )
            }}
          >
            {value.title}
          </a>
          {body(value)}
        </Embed>
      ),
  })
}

const EmbedView = ({ target, bare }: { readonly target: EmbedTarget; readonly bare?: boolean }) =>
  target._tag === "Block" ? (
    <BlockEmbed blockId={target.blockId} bare={bare ?? false} />
  ) : (
    <PageEmbed name={target.name} bare={bare ?? false} />
  )

export const PropertyValue = ({
  name,
  value,
  onNavigate,
  editor,
  resolveAsset,
}: Pick<OutlinerProps, "onNavigate" | "editor" | "resolveAsset"> & {
  readonly name: string
  readonly value: string
}) => {
  const parent = use(RenderContext)
  const properties = use(PropertySettings)

  return (
    <RenderContext
      value={{
        ...parent,
        navigate: onNavigate,
        Embed: EmbedView,
        Query: QueryView,
        editor: editor ?? PlainTextEditor,
        resolveAsset: resolveAsset ?? parent.resolveAsset,
      }}
    >
      <style href="@seqno/outliner" precedence="default">
        {styles}
      </style>
      <Inlines nodes={propertyValue(name, value, 0, properties)} />
    </RenderContext>
  )
}

export const StaticBlock = ({
  block,
  onNavigate,
  resolveAsset,
  codeStyle,
}: Pick<OutlinerProps, "onNavigate" | "resolveAsset" | "codeStyle"> & {
  readonly block: Block
}) => {
  const parent = use(RenderContext)
  const dialectOf = use(PageDialects)

  return (
    <RenderContext
      value={{
        ...parent,
        navigate: onNavigate,
        Embed: EmbedView,
        Query: QueryView,
        editor: PlainTextEditor,
        resolveAsset: resolveAsset ?? parent.resolveAsset,
        readOnly: true,
        codeStyle: codeStyle ?? parent.codeStyle,
      }}
    >
      <style href="@seqno/outliner" precedence="default">
        {styles}
      </style>
      <HostBlock value={block.id}>
        <BlockView
          content={contentOf(block.text, dialectOf(block.pageId))}
          props={block.props}
          onMarker={() => {}}
        />
      </HostBlock>
    </RenderContext>
  )
}

const dropZone = (event: DragEvent<HTMLDivElement>, row: Row): DropTarget => {
  const box = event.currentTarget.getBoundingClientRect()
  const lower = event.clientY - box.top >= box.height / 2

  // oxlint-disable-next-line unicorn/prefer-number-coercion -- the value is a CSS length like 30px, and only parseFloat drops the unit
  const step = Number.parseFloat(
    getComputedStyle(event.currentTarget).getPropertyValue("--block-indent"),
  )

  const nested = event.clientX - box.left >= (row.depth + 2) * (Number.isNaN(step) ? 30 : step)

  return { blockId: row.block.id, zone: lower ? (nested ? "child" : "after") : "before" }
}

const OutlineView = (props: OutlinerProps & { readonly tree: PageTree }) => {
  const { tree, pageId, zoom, onNavigate, resolveAsset, onBlockMenu } = props
  const Editor = props.editor ?? PlainTextEditor
  const vim = props.vim ?? false
  const embedded = props.embedded ?? false
  const documentMode = use(DocumentMode)
  const addable = props.addable ?? false
  const dialectOf = use(PageDialects)
  const parent = use(RenderContext)
  const assets = use(AssetActions)
  const readOnly = props.readOnly ?? parent.readOnly
  const counts = AsyncResult.getOrElse(useAtomValue(blockRefCountsAtom), () => noCounts)
  const registry = useContext(RegistryContext)
  const run = useAtomSet(dispatchAtom, { mode: "promiseExit" })
  const runAll = useAtomSet(dispatchAllAtom, { mode: "promiseExit" })

  const dispatchAll: EditorSlotProps["dispatchAll"] = async (commands, edit) =>
    await runAll(edit === undefined ? commands : { commands, edit }).then(Exit.isSuccess)

  const toolbar = useRef<HTMLButtonElement>(null)
  const pressed = useRef<BlockId | null>(null)
  const swept = useRef(false)
  const vimKeys = useRef("")
  const historyQueue = useRef(Promise.resolve())
  const linewise = useRef(false)
  const chord = useRef("")
  const [localEditing, setLocalEditing] = useState<Editing | null>(null)
  const [request, setRequest] = useAtom(editRequest)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [dragged, setDragged] = useState<readonly BlockId[]>([])
  const [drop, setDrop] = useState<DropTarget | null>(null)
  const [hoveredGuide, setHoveredGuide] = useState<BlockId | null>(null)
  const [toggledRefs, setToggledRefs] = useState<ReadonlySet<BlockId>>(() => new Set())

  const refsOpen = (blockId: BlockId) =>
    toggledRefs.has(blockId) !== (blockId === zoom && !embedded)

  const toggleRefs = (blockId: BlockId) => {
    const next = new Set(toggledRefs)

    if (!next.delete(blockId)) {
      next.add(blockId)
    }

    setToggledRefs(next)
  }

  const laid = layOut(tree, zoom, embedded)
  const { view } = laid
  const rows = view.rows

  const requested =
    request !== null && (props.takesEdits ?? !embedded) && laid.positions.has(request.blockId)
      ? request
      : null

  const editing = requested ?? localEditing
  const indexOf = (blockId: BlockId) => laid.positions.get(blockId) ?? -1

  const {
    placed,
    trailing,
    element: container,
    attach,
    measure,
    reveal: revealIndex,
  } = useVirtualList({
    id: listId(pageId, zoom),
    windowed: props.windowed ?? false,
    count: rows.length,
    estimate: laid.estimate,
    key: laid.key,
    overscan: 20,
    keep: [editing === null ? -1 : indexOf(editing.blockId), ...dragged.map(indexOf)],
  })

  const setEditing = (next: Editing | null) => {
    setLocalEditing(next)

    if (request !== null) {
      setRequest(null)
    }
  }

  const after = (command: Command, then: (events: readonly GraphEvent[]) => void) => {
    void run(command).then(Exit.match({ onFailure: () => {}, onSuccess: then }))
  }

  const history = (step: HistoryStep, land: "Edit" | "Select" = "Edit") => {
    const current = editing?.blockId

    const replay = async () => {
      const before = latest().rows.map((row) => row.block)
      const exit = await run({ _tag: step })

      if (Exit.isFailure(exit)) {
        return
      }

      const events = exit.value
      const focus = historyFocus(events, before)

      if (land === "Select") {
        const near = focus?.blockId ?? latest().rows[0]?.block.id

        if (near !== undefined) {
          select(near)
        }

        return
      }

      const kept =
        focus === null
          ? current !== undefined &&
            !events.some((event) => event._tag === "BlockDeleted" && event.blockId === current)
          : focus.blockId === current

      if (kept) {
        return
      }

      setSelection(null)
      setLocalEditing(null)
      setRequest(focus)
    }

    historyQueue.current = historyQueue.current.then(replay)
  }

  const dispatch = (command: Command) => {
    if (command._tag === "Undo" || command._tag === "Redo") {
      history(command._tag)
    } else {
      void run(command)
    }
  }

  const range = selectedRange(rows, selection)
  const selected = range === null ? [] : rows.slice(range[0], range[1]).map((row) => row.block.id)
  const selectedSet = new Set(selected)
  const highlighted = highlights(rows, range)
  const selectionRoots = selected.length === 0 ? null : nonEmpty(topLevel(view, selected))
  const openMenu = onBlockMenu ?? parent.openMenu

  const reveal = (blockId: BlockId) => {
    const shown = container.current?.querySelector(`[data-block-id="${blockId}"]`) ?? null

    if (shown === null) {
      revealIndex(indexOf(blockId))
    } else {
      shown.scrollIntoView({ block: "nearest" })
    }
  }

  const edit = (block: Block, caret: number) => {
    setSelection(null)
    setEditing({ blockId: block.id, caret })
  }

  const focusTree = () => container.current?.focus({ preventScroll: true })

  const select = (blockId: BlockId, anchor: BlockId = blockId) => {
    setEditing(null)
    setSelection({ anchor, head: blockId })
    focusTree()
    reveal(blockId)
  }

  const latest = (): Outline =>
    Option.match(AsyncResult.value(registry.get(pageTreeAtom(pageId))), {
      onNone: () => view,
      onSome: (current) => layOut(current, zoom, embedded).view,
    })

  const setTask = (block: Block, marker: Marker | null) => {
    const change = setMarker(block.text, marker)

    if (change !== null) {
      dispatch({ _tag: "EditText", blockId: block.id, ...change })
    }
  }

  const moveBy = (now: Outline, blockIds: readonly BlockId[], direction: -1 | 1) => {
    const [first] = blockIds
    const last = blockIds.at(-1)
    const chosen = nonEmpty(blockIds)

    if (first === undefined || last === undefined || chosen === null) {
      return
    }

    const parentId = now.parentOf(first)

    if (blockIds.some((id) => now.parentOf(id) !== parentId)) {
      return
    }

    const siblings = now.children(parentId)
    const start = siblings.findIndex((block) => block.id === first)
    const end = siblings.findIndex((block) => block.id === last)

    if (direction === -1 && start > 0) {
      const before = siblings[start - 2]
      dispatch(afterAnchor({ _tag: "MoveBlocks", blockIds: chosen, parentId }, before?.id))
    } else if (direction === 1 && end !== -1 && end < siblings.length - 1) {
      const next = siblings[end + 1]

      if (next !== undefined) {
        dispatch({ _tag: "MoveBlocks", blockIds: chosen, parentId, after: next.id })
      }
    }
  }

  const insertAndEdit = (command: Command) => {
    after(command, (events) => {
      const created = events.find((event) => event._tag === "BlockUpserted")

      if (created?._tag === "BlockUpserted") {
        setEditing({ blockId: created.block.id, caret: 0 })
      }
    })
  }

  const newBlock = (now: Outline, row: Row, below: boolean) => {
    const { block } = row
    const inside = block.id === zoom || (below && row.hasChildren && row.expanded)
    const siblings = now.children(block.parentId)
    const before = siblings[siblings.findIndex((sibling) => sibling.id === block.id) - 1]
    const anchor = below ? block : before
    insertAndEdit(
      afterAnchor(
        { _tag: "InsertBlock", pageId, parentId: inside ? block.id : block.parentId, text: "" },
        inside ? undefined : anchor?.id,
      ),
    )
  }

  const onIntent = (blockId: BlockId) => (intent: EditorIntent) => {
    const now = latest()
    const index = now.rows.findIndex((row) => row.block.id === blockId)
    const row = now.rows[index]

    if (row === undefined) {
      return
    }

    const block = row.block
    const previous = now.rows[index - 1]?.block
    const next = now.rows[index + 1]?.block
    const siblings = now.children(block.parentId)
    const isLastChild = siblings.at(-1)?.id === block.id
    EditorIntent.match(intent, {
      Split: ({ at }) => {
        if (block.text === "" && block.parentId !== null && block.id !== zoom && isLastChild) {
          dispatch({ _tag: "Outdent", blockIds: [block.id] })

          return
        }

        after({ _tag: "SplitBlock", blockId: block.id, at }, (events) => {
          const created = createdBlock(events, block.id)

          if (created !== undefined) {
            setEditing({ blockId: created, caret: 0 })
          }
        })
      },
      MergeWithPrevious: () => {
        if (previous === undefined) {
          return
        }

        dispatch({ _tag: "MergeWithPrevious", blockId: block.id })
        edit(previous, previous.text.length)
      },
      Indent: () => {
        dispatch({ _tag: "Indent", blockIds: [block.id] })
      },
      Outdent: () => {
        dispatch({ _tag: "Outdent", blockIds: [block.id] })
      },
      FocusPrevious: () => {
        if (previous !== undefined) {
          edit(previous, previous.text.length)
        }
      },
      FocusNext: () => {
        if (next !== undefined) {
          edit(next, 0)
        }
      },
      Exit: () => {
        select(block.id)
      },
      SelectUp: () => {
        select(previous?.id ?? block.id, block.id)
      },
      SelectDown: () => {
        select(next?.id ?? block.id, block.id)
      },
      MoveUp: () => {
        moveBy(now, [block.id], -1)
      },
      MoveDown: () => {
        moveBy(now, [block.id], 1)
      },
      Collapse: () => {
        if (row.hasChildren) {
          dispatch({ _tag: "SetCollapsed", blockId: block.id, collapsed: true })
        }
      },
      Expand: () => {
        if (row.hasChildren) {
          dispatch({ _tag: "SetCollapsed", blockId: block.id, collapsed: false })
        }
      },
      NewBlock: ({ below }) => {
        newBlock(now, row, below)
      },
    })
  }

  const markdown = (blockIds: readonly BlockId[]) =>
    blockIds
      .flatMap((id) => {
        const row = rows[indexOf(id)]

        return row === undefined ? [] : [markdownOf(view, row.block, 0)]
      })
      .join("\n")

  const copy = (blockIds: readonly BlockId[]) => {
    const text = markdown(blockIds)
    void navigator.clipboard.writeText(text).catch(() => {})

    return text
  }

  const clearSelection = () => {
    setSelection(null)
    focusTree()
  }

  const remove = (blockIds: readonly [BlockId, ...BlockId[]]) => {
    dispatch({ _tag: "DeleteBlocks", blockIds })
    clearSelection()
  }

  const cycleTasks = (blockIds: readonly BlockId[]) => {
    for (const id of blockIds) {
      const block = rows[indexOf(id)]?.block

      if (block !== undefined) {
        setTask(block, nextMarker(contentOf(block.text, dialectOf(block.pageId)).marker))
      }
    }
  }

  const runBlockKey = (action: BlockKey, visual: boolean) => {
    const head = selection === null ? -1 : indexOf(selection.head)
    const anchor = visual ? (selection?.anchor ?? null) : null
    const chosen = selectionRoots

    const go = (index: number) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, index))]

      if (row !== undefined) {
        select(row.block.id, anchor ?? row.block.id)
      }
    }

    const row = rows[head]

    const put = (below: boolean) => {
      const text = registry.get(blockRegister)
      const target = below ? chosen?.at(-1) : chosen?.[0]
      const blocks = text === null ? null : nonEmpty(pastedBlocks(text) ?? [])

      if (target === undefined || blocks === null) {
        return
      }

      const parentId = view.parentOf(target)
      const siblings = view.children(parentId)
      const before = siblings[siblings.findIndex((sibling) => sibling.id === target) - 1]
      const anchorId = below ? target : before?.id
      after(afterAnchor({ _tag: "InsertBlocks", pageId, parentId, blocks }, anchorId), (events) => {
        const first = events.find((event) => event._tag === "BlockUpserted")

        if (first?._tag === "BlockUpserted") {
          select(first.block.id)
        }
      })
    }

    linewise.current =
      visual && (action._tag === "Move" || action._tag === "Top" || action._tag === "Bottom")
    BlockKey.match(action, {
      Move: ({ by }) => {
        go(head === -1 ? (by > 0 ? 0 : rows.length - 1) : head + by)
      },
      Top: () => {
        go(0)
      },
      Bottom: () => {
        go(rows.length - 1)
      },
      Edit: ({ at }) => {
        if (row !== undefined) {
          edit(row.block, at === "Start" ? 0 : row.block.text.length)
        }
      },
      NewBlock: ({ below }) => {
        if (row !== undefined) {
          newBlock(view, row, below)
        }
      },
      Delete: () => {
        if (chosen === null) {
          return
        }

        const end = Math.max(...chosen.map((id) => rows[indexOf(id)]?.end ?? 0))
        const next = rows[end] ?? rows[indexOf(chosen[0]) - 1]
        registry.set(blockRegister, copy(chosen))
        dispatch({ _tag: "DeleteBlocks", blockIds: chosen })

        if (next === undefined) {
          setSelection(null)
        } else {
          select(next.block.id)
        }
      },
      Yank: () => {
        if (chosen === null) {
          return
        }

        registry.set(blockRegister, copy(chosen))
        select(chosen[0])
      },
      Put: ({ below }) => {
        put(below)
      },
      Indent: () => {
        if (chosen !== null) {
          dispatch({ _tag: "Indent", blockIds: chosen })
        }
      },
      Outdent: () => {
        if (chosen !== null) {
          dispatch({ _tag: "Outdent", blockIds: chosen })
        }
      },
      Fold: ({ collapsed }) => {
        for (const id of chosen ?? []) {
          const folded = rows[indexOf(id)]

          if (folded?.hasChildren === true) {
            dispatch({ _tag: "SetCollapsed", blockId: id, collapsed: collapsed ?? folded.expanded })
          }
        }
      },
      Visual: () => {
        linewise.current = !visual

        if (visual && selection !== null) {
          select(selection.head)
        }
      },
      Undo: () => {
        history("Undo", "Select")
      },
      Redo: () => {
        history("Redo", "Select")
      },
    })
  }

  const onVimKey = (event: KeyboardEvent<HTMLDivElement>): boolean => {
    if (event.metaKey || event.altKey) {
      return false
    }

    const key = event.ctrlKey
      ? event.key.toLowerCase() === "r"
        ? "<C-r>"
        : null
      : event.key.length === 1
        ? event.key
        : null

    if (key === null) {
      return false
    }

    const visual = selection !== null && (linewise.current || selection.anchor !== selection.head)
    const read = readBlockKey(vimKeys.current, key, visual)
    vimKeys.current = read.pending

    if (read.action !== null) {
      runBlockKey(read.action, visual)
    }

    return read.handled
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      return
    }

    if (vim && onVimKey(event)) {
      event.preventDefault()

      return
    }

    const mod = event.metaKey || event.ctrlKey
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    const head = selection === null ? -1 : indexOf(selection.head)
    const anchor = selection === null ? -1 : indexOf(selection.anchor)
    const chosen = selectionRoots
    const vertical = key === "ArrowUp" || key === "ArrowDown"
    const down = key === "ArrowDown"
    const step = historyStep(event)
    const chorded = chord.current
    chord.current = !mod && !event.altKey && key === "t" ? "t" : ""

    if (event.altKey && key === "F10" && toolbar.current !== null) {
      toolbar.current.focus()
    } else if (step !== null) {
      history(step)
    } else if (vertical && isMoveChord(event) && chosen !== null) {
      moveBy(view, chosen, down ? 1 : -1)
    } else if (chorded === "t" && key === "n" && chosen !== null) {
      const listed = chosen.every((id) => rows[indexOf(id)]?.block.props[orderListKey] === "number")
      void dispatchAll(
        chosen.map((id) => ({
          _tag: "SetProperty",
          target: { _tag: "BlockTarget", blockId: id },
          key: orderListKey,
          value: listed ? null : "number",
        })),
      )
    } else if (mod && key === ";" && chosen !== null) {
      const first = rows[indexOf(chosen[0])]
      const collapsed = first?.expanded ?? false
      void dispatchAll(
        chosen.flatMap((id): readonly Command[] =>
          rows[indexOf(id)]?.hasChildren === true
            ? [{ _tag: "SetCollapsed", blockId: id, collapsed }]
            : [],
        ),
      )
    } else if (
      (key === "ArrowLeft" || key === "ArrowRight") &&
      !mod &&
      !event.altKey &&
      !event.shiftKey &&
      chosen !== null
    ) {
      const block =
        rows[indexOf(key === "ArrowLeft" ? chosen[0] : (chosen.at(-1) ?? chosen[0]))]?.block

      if (block !== undefined) {
        edit(block, key === "ArrowLeft" ? 0 : block.text.length)
      }
    } else if (vertical && mod) {
      for (const id of selected) {
        if (rows[indexOf(id)]?.hasChildren === true) {
          dispatch({ _tag: "SetCollapsed", blockId: id, collapsed: !down })
        }
      }
    } else if (vertical && (event.shiftKey || event.altKey) && selection !== null) {
      const target = down ? (head >= anchor ? (rows[head]?.end ?? head + 1) : head + 1) : head - 1
      const row = rows[Math.max(0, Math.min(rows.length - 1, target))]

      if (row !== undefined) {
        select(row.block.id, selection.anchor)
      }
    } else if (vertical) {
      const target = head === -1 ? (down ? 0 : rows.length - 1) : head + (down ? 1 : -1)
      const row = rows[Math.max(0, Math.min(rows.length - 1, target))]

      if (row !== undefined) {
        select(row.block.id)
      }
    } else if (key === "Escape" && selection !== null) {
      vimKeys.current = ""

      if (vim && (linewise.current || selection.anchor !== selection.head)) {
        select(selection.head)
      } else {
        setSelection(null)
      }

      linewise.current = false
    } else if (key === "Enter" && mod && chosen !== null) {
      cycleTasks(chosen)
    } else if (key === "Enter" && event.shiftKey && selection !== null) {
      onNavigate({ _tag: "SidebarBlock", blockId: selection.head })
    } else if (key === "Enter" && head !== -1) {
      const block = rows[head]?.block

      if (block !== undefined) {
        edit(block, block.text.length)
      }
    } else if (key === "Tab" && chosen !== null) {
      dispatch({ _tag: event.shiftKey ? "Outdent" : "Indent", blockIds: chosen })
    } else if ((key === "Backspace" || key === "Delete") && chosen !== null) {
      remove(chosen)
    } else if (mod && key === "a" && event.shiftKey) {
      const first = rows[0]
      const last = rows.at(-1)

      if (first !== undefined && last !== undefined) {
        select(last.block.id, first.block.id)
      }
    } else if (mod && key === "a" && selection !== null) {
      const up = view.parentOf(selection.head)

      if (up !== null && indexOf(up) !== -1) {
        select(up)
      }
    } else if (mod && key === "c" && chosen !== null) {
      copy(chosen)
    } else if (mod && key === "x" && chosen !== null) {
      copy(chosen)
      remove(chosen)
    } else {
      return
    }

    event.preventDefault()
  }

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const last = selectionRoots?.at(-1)

    if (event.target !== event.currentTarget || last === undefined) {
      return
    }

    const text = event.clipboardData.getData("text/plain")

    const blocks = nonEmpty(
      pastedBlocks(text) ?? (text.trim() === "" ? [] : [{ text, props: {}, children: [] }]),
    )

    if (blocks === null) {
      return
    }

    event.preventDefault()
    dispatch({ _tag: "InsertBlocks", pageId, parentId: view.parentOf(last), after: last, blocks })
  }

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget

    if (
      next === container.current ||
      (next instanceof Node && event.currentTarget.contains(next))
    ) {
      return
    }

    if (next instanceof Element && next.closest("[data-keeps-selection]") !== null) {
      return
    }

    if (event.target === event.currentTarget || event.currentTarget !== container.current) {
      setSelection(null)
    }
  }

  const actionsFor = (row: Row): RowActions => {
    const block = row.block

    return {
      toggle: () => {
        dispatch({ _tag: "SetCollapsed", blockId: block.id, collapsed: row.expanded })
      },
      bullet: (event) => {
        onNavigate(
          event.shiftKey
            ? { _tag: "SidebarBlock", blockId: block.id }
            : { _tag: "Zoom", pageId, blockId: block.id },
        )
      },
      content: (event) => {
        if (readOnly) {
          return
        }

        if (event.shiftKey) {
          event.preventDefault()
          window.getSelection()?.removeAllRanges()
          select(block.id, selection?.anchor ?? editing?.blockId ?? block.id)

          return
        }

        if (editing?.blockId === block.id || hasTextSelection() || swept.current) {
          return
        }

        edit(block, caretFromPoint(event.clientX, event.clientY) ?? block.text.length)
      },
      dragStart: (event) => {
        if (readOnly) {
          event.preventDefault()

          return
        }

        const ids = selectedSet.has(block.id) ? selected : [block.id]
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", ids.join("\n"))
        setEditing(null)
        setDragged(ids)
      },
      dragEnd: () => {
        setDragged([])
        setDrop(null)
      },
      dragOver: (event) => {
        if (dragged.length === 0 && carriesFiles(event.dataTransfer) && !readOnly) {
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"

          return
        }

        const target = dropZone(event, row)

        if (moveCommand(view, dragged, target) === null) {
          return
        }

        event.preventDefault()
        event.dataTransfer.dropEffect = "move"

        if (drop?.blockId !== target.blockId || drop.zone !== target.zone) {
          setDrop(target)
        }
      },
      drop: (event) => {
        event.preventDefault()
        const files = [...event.dataTransfer.files]

        if (dragged.length === 0 && files.length > 0 && !readOnly) {
          const saveDropped = async () => {
            const links = await assets.saveFiles(files, dialectOf(pageId))

            if (links.length === 0) {
              return
            }

            const text = links.join(" ")
            dispatch(
              block.text.trim() === ""
                ? {
                    _tag: "EditText",
                    blockId: block.id,
                    from: 0,
                    to: block.text.length,
                    insert: text,
                  }
                : {
                    _tag: "InsertBlocks",
                    pageId,
                    parentId: block.parentId,
                    after: block.id,
                    blocks: [{ text, props: {}, children: [] }],
                  },
            )
          }

          void saveDropped()

          return
        }

        const command = moveCommand(view, dragged, dropZone(event, row))

        if (command !== null) {
          dispatch(command)
        }

        setDragged([])
        setDrop(null)
      },
      press: (event) => {
        if (readOnly || event.button !== 0 || event.shiftKey) {
          return
        }

        pressed.current = block.id
        swept.current = false
        window.addEventListener(
          "pointerup",
          () => {
            pressed.current = null
          },
          { once: true },
        )
      },
      sweep: (event) => {
        const origin = pressed.current

        if (origin === null || (event.buttons & 1) === 0) {
          return
        }

        if (origin === block.id && selection?.anchor !== origin) {
          return
        }

        swept.current = true
        window.getSelection()?.removeAllRanges()
        select(block.id, origin)
      },
      guide: setHoveredGuide,
      references: () => {
        toggleRefs(block.id)
      },
      menu: (event) => {
        if (openMenu === undefined) {
          return
        }

        event.preventDefault()
        const targets = selectedSet.has(block.id) ? selectionRoots : null

        if (targets === null) {
          select(block.id)
        }

        openMenu({ pageId, blockIds: targets ?? [block.id], x: event.clientX, y: event.clientY })
      },
      fold: (ancestor) => {
        setHoveredGuide(null)
        dispatch({ _tag: "SetCollapsed", blockId: ancestor, collapsed: true })
      },
    }
  }

  const renderer: Renderer = {
    navigate: onNavigate,
    depth: parent.depth + (embedded ? 1 : 0),
    localBlock: (uuid) => tree.blocks.find((block) => isBlockRefTo(block, uuid)),
    Embed: EmbedView,
    Query: QueryView,
    editor: Editor,
    resolveAsset: resolveAsset ?? parent.resolveAsset,
    openMenu,
    vim,
    readOnly,
    codeStyle: props.codeStyle ?? parent.codeStyle,
  }

  const renderRow = (row: Row, index: number) => {
    const block = row.block
    const isEditing = editing?.blockId === block.id
    const parsed = contentOf(block.text, dialectOf(block.pageId))

    const content =
      parsed.heading === null && parsed.title !== null && block.props["heading"] === "true"
        ? { ...parsed, heading: Math.min(row.depth + 1, 6) }
        : parsed

    const ownRef = (block.props["id"] ?? "").toLowerCase()
    const refId = counts[block.id] === undefined && ownRef !== "" ? ownRef : block.id
    const references = counts[refId] ?? 0
    const refsShown = references > 0 && refsOpen(block.id)

    return (
      <RowView
        key={block.id}
        row={row}
        content={content}
        ordinal={laid.ordinals[index] ?? null}
        firstChild={index > 0 && rows[index - 1]?.block.id === block.parentId}
        nextPath={rows[index + 1]?.path ?? []}
        selected={selectedSet.has(block.id)}
        dragged={dragged.includes(block.id)}
        highlight={highlighted.get(index)}
        dropZone={drop?.blockId === block.id ? drop.zone : null}
        hoveredGuide={hoveredGuide}
        documentMode={documentMode}
        canToggle={row.hasChildren && !(block.id === zoom && !embedded)}
        references={references}
        referencesOpen={refsShown}
        childRefs={view.childRefs(block.id)}
        below={refsShown ? <BlockRefs uuid={refId} /> : null}
        index={index}
        measure={measure}
        actions={actionsFor(row)}
      >
        {isEditing ? (
          <Editor
            block={block}
            caret={Math.min(editing.caret, block.text.length)}
            dispatch={dispatch}
            dispatchAll={dispatchAll}
            onIntent={onIntent(block.id)}
          />
        ) : (
          <HostBlock value={block.id}>
            <BlockView
              content={content}
              props={block.props}
              block={block}
              onMarker={(marker) => {
                setTask(block, marker)
              }}
              {...(readOnly
                ? {}
                : {
                    onCode: (start: number, end: number, insert: string) => {
                      dispatch({
                        _tag: "EditText",
                        blockId: block.id,
                        from: start,
                        to: end,
                        insert,
                      })
                    },
                  })}
            />
          </HostBlock>
        )}
      </RowView>
    )
  }

  const tail = view.children(zoom)

  const addBlock = (parentId: BlockId | null, last: BlockId | undefined) => {
    insertAndEdit(afterAnchor({ _tag: "InsertBlock", pageId, parentId, text: "" }, last))
  }

  const body = placed.flatMap(({ index, gap }) => {
    const row = rows[index]

    if (row === undefined) {
      return []
    }

    const shown = renderRow(row, index)

    return gap === 0 ? [shown] : [<Gap key={`gap-${row.block.id}`} height={gap} />, shown]
  })

  return (
    <RenderContext value={renderer}>
      <div
        {...logseq("seqno-outliner", embedded, documentMode)}
        data-embedded={embedded ? true : undefined}
        data-document-mode={documentMode || undefined}
      >
        <style href="@seqno/outliner" precedence="default">
          {styles}
        </style>
        {zoom !== null && !embedded && view.trail.length > 0 ? (
          <Breadcrumbs
            title={tree.page.title}
            trail={view.trail.slice(0, -1)}
            onNavigate={onNavigate}
            pageId={pageId}
          />
        ) : null}
        <div
          ref={attach}
          {...logseq("seqno-outline", documentMode)}
          role="tree"
          aria-label="Outline"
          aria-multiselectable
          tabIndex={0}
          onKeyDown={readOnly ? undefined : onKeyDown}
          onPaste={readOnly ? undefined : onPaste}
          onBlur={onBlur}
        >
          {body}
          {trailing === 0 ? null : <Gap key="gap-end" height={trailing} />}
          {embedded || readOnly ? null : rows.length === 0 ? (
            <AddBlock
              className="seqno-add-first"
              label="Click here to start writing"
              onAdd={() => {
                addBlock(null, undefined)
              }}
            />
          ) : !addable || tail.at(-1)?.text.trim() === "" ? null : (
            <AddBlock
              className="seqno-add-last"
              label="Add a block"
              onAdd={() => {
                addBlock(zoom, tail.at(-1)?.id)
              }}
            />
          )}
        </div>
        {readOnly || selected.length < 2 || selectionRoots === null ? null : (
          <SelectionToolbar
            ref={toolbar}
            count={selected.length}
            onCopy={() => {
              copy(selectionRoots)
            }}
            onIndent={(direction) => {
              dispatch({ _tag: direction, blockIds: selectionRoots })
            }}
            onCycle={() => {
              cycleTasks(selectionRoots)
            }}
            onDelete={() => {
              remove(selectionRoots)
            }}
            onMore={
              openMenu === undefined
                ? undefined
                : (x, y) => {
                    openMenu({ pageId, blockIds: selectionRoots, x, y })
                  }
            }
            onClear={clearSelection}
            onReturn={focusTree}
            onBlur={onBlur}
          />
        )}
      </div>
    </RenderContext>
  )
}
