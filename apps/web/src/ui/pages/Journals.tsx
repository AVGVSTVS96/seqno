import { logseq } from "@seqno/dom"
import { useAtomValue } from "@effect/atom-react"
import { NestedLists, readingRow, useVirtualList } from "@seqno/outliner"
import { journals } from "../../atoms.ts"
import { PageView } from "../PageView.tsx"
import { today } from "./atoms.ts"

const estimateDay = () => 600

const insideReferences = ({ target }: MutationRecord) =>
  target instanceof Element && target.closest(".seqno-page-references") !== null

const holdWhileReferencesLoad = (list: HTMLElement, main: HTMLElement) => {
  let row: HTMLElement | undefined
  let top = 0
  let offset = 0

  const remember = () => {
    offset = main.scrollTop
    row = offset === 0 ? undefined : readingRow(main)
    top = row?.getBoundingClientRect().top ?? 0
  }

  const release = () => {
    row = undefined
  }

  const changes = new MutationObserver((records) => {
    if (row?.isConnected === true && offset === main.scrollTop && records.some(insideReferences)) {
      main.scrollTop += row.getBoundingClientRect().top - top
      offset = main.scrollTop
    }
  })

  changes.observe(list, { childList: true, subtree: true })
  main.addEventListener("scrollend", remember)
  main.addEventListener("pointerdown", release, true)
  main.addEventListener("keydown", release, true)

  return () => {
    changes.disconnect()
    main.removeEventListener("scrollend", remember)
    main.removeEventListener("pointerdown", release, true)
    main.removeEventListener("keydown", release, true)
  }
}

const Gap = ({ height }: { readonly height: number }) => (
  <div className="seqno-journals-gap" aria-hidden style={{ height }} />
)

export const Journals = () => {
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

    const stop = holdWhileReferencesLoad(element, main)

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
