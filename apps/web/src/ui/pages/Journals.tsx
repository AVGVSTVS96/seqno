import { useRef } from "react"
import { logseq } from "@seqno/dom"
import { useAtomValue } from "@effect/atom-react"
import { NestedLists, readingRow, useVirtualList } from "@seqno/outliner"
import { journals } from "../../atoms.ts"
import { PageView } from "../PageView.tsx"
import { today } from "./atoms.ts"

const estimateDay = () => 600

const insideReferences = ({ target }: MutationRecord) =>
  target instanceof Element && target.closest(".seqno-page-references") !== null

interface JournalAnchor {
  settled: boolean
  row: HTMLElement | undefined
  top: number
}

const holdWhileReferencesLoad = (list: HTMLElement, main: HTMLElement, anchor: JournalAnchor) => {
  const remember = () => {
    anchor.settled = main.scrollTop > 0
    anchor.row = anchor.settled ? readingRow(main) : undefined
    anchor.top = anchor.row?.getBoundingClientRect().top ?? 0
  }

  const release = () => {
    anchor.settled = false
    anchor.row = undefined
  }

  const changes = new MutationObserver((records) => {
    if (!anchor.settled) {
      return
    }

    const { row, top } = anchor

    if (row?.isConnected !== true) {
      remember()
    } else if (records.some(insideReferences)) {
      main.scrollTop += row.getBoundingClientRect().top - top
      anchor.top = row.getBoundingClientRect().top
    }
  })

  changes.observe(list, { childList: true, subtree: true })
  main.addEventListener("scrollend", remember)
  main.addEventListener("wheel", release, { capture: true, passive: true })
  main.addEventListener("touchstart", release, { capture: true, passive: true })
  main.addEventListener("pointerdown", release, true)
  main.addEventListener("keydown", release, true)

  return () => {
    changes.disconnect()
    main.removeEventListener("scrollend", remember)
    main.removeEventListener("wheel", release, true)
    main.removeEventListener("touchstart", release, true)
    main.removeEventListener("pointerdown", release, true)
    main.removeEventListener("keydown", release, true)
  }
}

const Gap = ({ height }: { readonly height: number }) => (
  <div className="seqno-journals-gap" aria-hidden style={{ height }} />
)

export const Journals = () => {
  const anchor = useRef<JournalAnchor>({ settled: false, row: undefined, top: 0 })
  const until = useAtomValue(today)
  const days = useAtomValue(journals).filter((page) => (page.journalDay ?? 0) <= until)

  const { placed, trailing, attach, measure } = useVirtualList({
    id: "journals",
    windowed: true,
    count: days.length,
    estimate: estimateDay,
    key: (index) => days[index]?.id ?? index,
    overscan: 2,
  })

  const mount = (element: HTMLElement | null) => {
    const detach = attach(element)
    const main = element?.closest("main")

    if (element === null || !main) {
      return detach
    }

    const stop = holdWhileReferencesLoad(element, main, anchor.current)

    return () => {
      stop()
      detach?.()
    }
  }

  return (
    <div ref={mount} {...logseq("seqno-journals")}>
      <NestedLists>
        {placed.flatMap(({ index, gap }) => {
          const page = days[index]

          if (page === undefined) {
            return []
          }

          const day = (
            <div key={page.id} ref={measure} data-index={index} {...logseq("seqno-journal")}>
              <PageView page={page} zoom={null} inJournals />
            </div>
          )

          return gap === 0 ? [day] : [<Gap key={`gap-${page.id}`} height={gap} />, day]
        })}
      </NestedLists>
      {trailing === 0 ? null : <Gap key="gap-end" height={trailing} />}
    </div>
  )
}
