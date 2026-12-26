import appCss from "./styles.css?inline"
import { RegistryContext, scheduleTask } from "@effect/atom-react"
import { RouterProvider } from "@tanstack/react-router"
import { Layer } from "effect"
import { AsyncResult, AtomRegistry } from "effect/reactivity"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { coreLayer, rejectionAtom } from "@seqno/outliner"
import { pluginFiles } from "@seqno/plugins"
import {
  graphMoves,
  lastGraph,
  openGraph,
  prefersDark,
  remembersGraph,
  saveState,
  startingGraph,
} from "./atoms.ts"
import { WorkerCore } from "./core.ts"
import { embedded, forwardEscape, toParent } from "./embed.ts"
import { demoGraph } from "./graph-locations.ts"
import { markLogseqDocument } from "./logseq-document.ts"
import { router } from "./router.tsx"
import { startPluginHost } from "./ui/plugins/start.ts"
import { installDesktop } from "./ui/shell/Desktop.tsx"
import { notify } from "./ui/shell/Notices.tsx"

const registry = AtomRegistry.make({
  scheduleTask,
  defaultIdleTTL: 400,
  initialValues: [
    [coreLayer, Layer.orDie(WorkerCore)],
    [remembersGraph, !embedded],
  ],
})

const darkScheme = matchMedia("(prefers-color-scheme: dark)")

registry.set(prefersDark, darkScheme.matches)

darkScheme.addEventListener("change", (event) => {
  registry.set(prefersDark, event.matches)
})

markLogseqDocument(registry, router)

registry.subscribe(
  graphMoves,
  (moves) => {
    if (AsyncResult.isSuccess(moves)) {
      location.reload()
    }
  },
  { immediate: true },
)

registry.subscribe(rejectionAtom, ({ count, reason }) => {
  if (count > 0) {
    notify(registry, `That change couldn't be applied: ${reason}`)
  }
})

const saveFailed = { now: false }

registry.subscribe(
  saveState,
  (state) => {
    saveFailed.now = AsyncResult.isSuccess(state) && state.value._tag === "Failed"
  },
  { immediate: true },
)

addEventListener("beforeunload", (event) => {
  if (saveFailed.now) {
    event.preventDefault()
  }
})

const starting = embedded
  ? { _tag: "Demo" as const, name: demoGraph }
  : startingGraph(registry.get(lastGraph))

if (starting !== null) {
  registry.set(openGraph, starting)
}

if (!embedded) {
  startPluginHost(registry, router)

  if (window.seqnoDesktop !== undefined) {
    installDesktop(registry, router)
  }
}

if (embedded) {
  document.documentElement.toggleAttribute("data-embed", true)
  addEventListener("keydown", forwardEscape)
  registry.subscribe(openGraph, (result) => {
    if (AsyncResult.isSuccess(result)) {
      toParent("ready")
    }
  })
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const files = new URLSearchParams({ plugins: pluginFiles.path, cache: pluginFiles.cache })
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js?${files}`, { scope: import.meta.env.BASE_URL })
    .catch(() => {})
}

await Promise.allSettled([
  document.fonts.load('16px "Inter Variable"'),
  document.fonts.load('italic 16px "Inter Variable"'),
])

const container = document.querySelector("#root")

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <style href="seqno/app" precedence="app">
        {appCss}
      </style>
      <RegistryContext.Provider value={registry}>
        <RouterProvider router={router} />
      </RegistryContext.Provider>
    </StrictMode>,
  )
}
