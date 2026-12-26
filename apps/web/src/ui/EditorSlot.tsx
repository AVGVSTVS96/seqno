import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { useRouter } from "@tanstack/react-router"
import { Effect, Equal, Match, Option, Schema, Stream } from "effect"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import { use, useContext } from "react"
import { BlockId } from "@seqno/domain"
import type { Command } from "@seqno/domain"
import { BlockEditor, createHandoff, EditorAction, LinkTarget } from "@seqno/editor"
import type { EditorHost, EditorUpdate } from "@seqno/editor"
import { blockAtom, PageDialects, pageTreeAtom } from "@seqno/outliner"
import type { EditorIntent, EditorSlotProps } from "@seqno/outliner"
import { editorCommands, hostAtom, slashCommands as pluginSlashCommands } from "@seqno/plugins"
import { pages } from "../atoms.ts"
import { saveAssets } from "./assets.ts"
import { referencedOnly } from "./pages/atoms.ts"
import { notify } from "./shell/Notices.tsx"
import { documentMode, vimMode } from "./shell/state.ts"
import { useNavigateTo } from "./pages/navigation.ts"
import { searchHits } from "./search/atoms.ts"
import { blockHits } from "./search/model.ts"

const handoff = createHandoff()

const intentOf = Match.type<Command>().pipe(
  Match.tags({
    SplitBlock: ({ at }): EditorIntent => ({ _tag: "Split", at }),
    MergeWithPrevious: (): EditorIntent => ({ _tag: "MergeWithPrevious" }),
    Indent: (): EditorIntent => ({ _tag: "Indent" }),
    Outdent: (): EditorIntent => ({ _tag: "Outdent" }),
  }),
  Match.option,
)

const sameBlock = (left: EditorUpdate, right: EditorUpdate) =>
  left.through === right.through &&
  left.block.text === right.block.text &&
  left.block.parentId === right.block.parentId &&
  Equal.equals(left.block.props, right.block.props)

const blockIdOf = Schema.decodeUnknownOption(BlockId)

export const EditorSlot = ({ block, caret, dispatch, dispatchAll, onIntent }: EditorSlotProps) => {
  const registry = useContext(RegistryContext)
  const router = useRouter()
  const navigateTo = useNavigateTo()
  const vim = useAtomValue(vimMode)
  const docMode = useAtomValue(documentMode)
  const dialect = use(PageDialects)(block.pageId)

  const commands = editorCommands(
    useAtomValue(hostAtom),
    useAtomValue(pluginSlashCommands),
    block.id,
  )

  const latest = () => AsyncResult.value(registry.get(pageTreeAtom(block.pageId)))

  const childrenOf = (parentId: BlockId | null) =>
    Option.match(latest(), {
      onNone: () => [],
      onSome: (tree) => tree.blocks.filter((candidate) => candidate.parentId === parentId),
    })

  const current = () =>
    Option.match(latest(), {
      onNone: () => block,
      onSome: (tree) => tree.blocks.find((candidate) => candidate.id === block.id) ?? block,
    })

  const mergeNext = () => {
    const self = current()
    const siblings = childrenOf(self.parentId)
    const index = siblings.findIndex((sibling) => sibling.id === self.id)
    const next = (self.collapsed ? undefined : childrenOf(self.id)[0]) ?? siblings[index + 1]

    if (index !== -1 && next !== undefined) {
      dispatch({ _tag: "MergeWithPrevious", blockId: next.id })
    }
  }

  const zoomOut = () => {
    const zoom = blockIdOf(router.state.location.search.zoom)

    if (Option.isSome(zoom)) {
      navigateTo({
        _tag: "Zoom",
        pageId: block.pageId,
        blockId: Option.match(latest(), {
          onNone: () => null,
          onSome: (tree) => tree.blocks.find((found) => found.id === zoom.value)?.parentId ?? null,
        }),
      })
    }
  }

  const openBlock = (blockId: BlockId) =>
    void Effect.runPromise(
      AtomRegistry.getResult(registry, blockAtom(blockId)).pipe(
        Effect.flatMap((found) =>
          Effect.sync(() => {
            navigateTo({ _tag: "Zoom", pageId: found.pageId, blockId })
          }),
        ),
        Effect.ignore,
      ),
    )

  const openBlockId = (uuid: string, sidebar: boolean) => {
    const blockId = blockIdOf(uuid)

    if (Option.isSome(blockId)) {
      if (sidebar) {
        navigateTo({ _tag: "SidebarBlock", blockId: blockId.value })
      } else {
        openBlock(blockId.value)
      }
    }
  }

  const open = (target: LinkTarget, sidebar: boolean) => {
    LinkTarget.match(target, {
      Url: ({ url }) => {
        window.open(url, "_blank", "noopener")
      },
      Page: ({ name }) => {
        navigateTo({ _tag: sidebar ? "SidebarPage" : "Page", name })
      },
      Block: ({ uuid }) => {
        openBlockId(uuid, sidebar)
      },
    })
  }

  const host: EditorHost = {
    dispatch: (command) => {
      Option.match(intentOf(command), {
        onSome: onIntent,
        onNone: () => {
          dispatch(command)
        },
      })
    },
    dispatchAll: async (batch, id) => await dispatchAll(batch, { pageId: block.pageId, id }),
    act: EditorAction.match({
      NewBlock: ({ below }) => {
        onIntent({ _tag: "NewBlock", below })
      },
      FocusPrevious: () => {
        onIntent({ _tag: "FocusPrevious" })
      },
      FocusNext: () => {
        onIntent({ _tag: "FocusNext" })
      },
      Exit: () => {
        onIntent({ _tag: "Exit" })
      },
      SelectUp: () => {
        onIntent({ _tag: "SelectUp" })
      },
      SelectDown: () => {
        onIntent({ _tag: "SelectDown" })
      },
      MoveUp: () => {
        onIntent({ _tag: "MoveUp" })
      },
      MoveDown: () => {
        onIntent({ _tag: "MoveDown" })
      },
      Collapse: () => {
        onIntent({ _tag: "Collapse" })
      },
      Expand: () => {
        onIntent({ _tag: "Expand" })
      },
      ToggleCollapse: () => {
        onIntent({ _tag: current().collapsed ? "Expand" : "Collapse" })
      },
      MergeNext: mergeNext,
      ZoomIn: () => {
        navigateTo({ _tag: "Zoom", pageId: block.pageId, blockId: block.id })
      },
      ZoomOut: zoomOut,
      Open: ({ target, sidebar }) => {
        open(target, sidebar)
      },
      Notify: ({ message }) => {
        notify(registry, message)
      },
    }),
    searchPages: () =>
      AtomRegistry.getResult(registry, pages).pipe(
        Effect.orElseSucceed(() => []),
        Effect.map((real) => [...real, ...registry.get(referencedOnly)]),
      ),
    searchBlocks: (query) =>
      AtomRegistry.getResult(registry, searchHits(query)).pipe(
        Effect.map((hits) =>
          blockHits(
            hits,
            Option.getOrElse(AsyncResult.value(registry.get(pages)), () => []),
          ).map(({ block: found, crumbs }) => ({ block: found, path: crumbs })),
        ),
        Effect.orElseSucceed(() => []),
      ),
    saveAssets: async (files) => await saveAssets(registry, files, dialect),
  }

  const updates = AtomRegistry.toStreamResult(registry, pageTreeAtom(block.pageId)).pipe(
    Stream.flatMap((tree) => {
      const found = tree.blocks.find((candidate) => candidate.id === block.id)

      return found === undefined
        ? Stream.empty
        : Stream.succeed({ block: found, through: tree.through ?? 0 })
    }),
    Stream.changesWith(sameBlock),
    Stream.ignore,
  )

  return (
    <BlockEditor
      block={block}
      cursor={{ _tag: "Offset", offset: caret }}
      updates={updates}
      host={host}
      handoff={handoff}
      vim={vim}
      documentMode={docMode}
      commands={commands}
      propertyStyle={dialect}
    />
  )
}
