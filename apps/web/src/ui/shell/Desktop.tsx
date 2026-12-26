import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { RegisteredRouter } from "@tanstack/react-router"
import { Effect, Exit } from "effect"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import type { Page } from "@seqno/domain"
import { CoreClient } from "@seqno/rpc"
import { appRuntime, graphFolder, openGraph, rightSidebar } from "../../atoms.ts"
import type { GraphSource } from "../../atoms.ts"
import { notify } from "./Notices.tsx"
import { MenuItem } from "./popover.tsx"

type FileAction = "open" | "reveal"

declare global {
  interface Window {
    readonly seqnoDesktop?: {
      readonly pageFile: (graph: string, file: string, action: FileAction) => Promise<boolean>
    }
  }
}

export const installDesktop = (registry: AtomRegistry.AtomRegistry, router: RegisteredRouter) => {
  const open = async (source: GraphSource) => {
    if (AsyncResult.isWaiting(registry.get(openGraph))) {
      return
    }

    registry.set(openGraph, source)

    const result = await Effect.runPromiseExit(
      AtomRegistry.getResult(registry, openGraph, { suspendOnWaiting: true }),
    )

    if (Exit.isSuccess(result)) {
      registry.set(rightSidebar, { _tag: "Clear" })
      await router.navigate({ to: "/" })
    }
  }

  window.addEventListener("seqno-open-folder", () => {
    void open({ _tag: "PickFolder" })
  })

  window.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files") === true) {
      event.preventDefault()
    }
  })

  const dropped = async (item: DataTransferItem) => {
    const handle = await item.getAsFileSystemHandle()

    if (handle instanceof FileSystemDirectoryHandle) {
      await open({ _tag: "PickFolder", handle })
    }
  }

  window.addEventListener(
    "drop",
    (event) => {
      const item = event.dataTransfer?.items[0]

      if (item?.webkitGetAsEntry()?.isDirectory !== true) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      void dropped(item).catch(() => {
        notify(registry, "Could not open the dropped folder.")
      })
    },
    true,
  )
}

const pageFileAction = appRuntime.fn(
  ({ page, action }: { readonly page: Page; readonly action: FileAction }, get) =>
    Effect.gen(function* () {
      const graph = get.registry.get(graphFolder)
      const desktop = window.seqnoDesktop

      if (graph === null || desktop === undefined) {
        return
      }

      const core = yield* CoreClient
      const files = yield* core.ListPageFiles()
      const file = files.find((entry) => entry.name === page.name)

      if (
        file === undefined ||
        !(yield* Effect.promise(
          async () => await desktop.pageFile(graph, file.path, action).catch(() => false),
        ))
      ) {
        notify(get.registry, "Could not find or open this page’s file in the graph folder.")
      }
    }),
)

export const PageFileActions = ({ page }: { readonly page: Page }) => {
  const run = useAtomSet(pageFileAction)
  const graph = useAtomValue(graphFolder)

  if (graph === null) {
    return null
  }

  return (
    <>
      <MenuItem
        onSelect={() => {
          run({ page, action: "reveal" })
        }}
      >
        Show in folder
      </MenuItem>
      <MenuItem
        onSelect={() => {
          run({ page, action: "open" })
        }}
      >
        Open in default app
      </MenuItem>
    </>
  )
}
