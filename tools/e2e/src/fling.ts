import type { Page } from "@playwright/test"

export interface Landing {
  readonly gaps: number
  readonly filled: boolean
  readonly moved: number
}

export const flingTo = async (page: Page, stops: readonly number[], items?: string) => {
  await page.getByRole("main").hover({ position: { x: 20, y: 120 } })
  await page.mouse.wheel(0, 120)

  return await page.evaluate(
    async (run) => {
      const scroller = document.querySelector(".main-content-container")

      if (!(scroller instanceof HTMLElement)) {
        throw new TypeError("no scroller")
      }

      const box = scroller.getBoundingClientRect()

      // oxlint-disable-next-line unicorn/consistent-function-scoping -- page.evaluate serializes this callback, so its helpers must live inside it
      const frame = async () =>
        await new Promise((resolve) => {
          requestAnimationFrame(resolve)
        })

      const shown = (selector: string) =>
        [...scroller.querySelectorAll(selector)].filter((element) => {
          const at = element.getBoundingClientRect()

          return at.height > 0 && at.bottom > box.top && at.top < box.bottom
        })

      const landings: Landing[] = []

      for (const stop of run.stops) {
        const target = (scroller.scrollHeight - scroller.clientHeight) * stop

        for (let step = 0; ; step++) {
          const left =
            Math.min(target, scroller.scrollHeight - scroller.clientHeight) - scroller.scrollTop

          if (Math.abs(left) <= 1) {
            break
          }

          if (step === 300) {
            throw new Error(`Fling stalled at ${scroller.scrollTop}px, ${left}px from the target`)
          }

          scroller.scrollTop += Math.sign(left) * Math.min(3000, Math.abs(left))
          await frame()
        }

        await frame()
        await frame()

        if (run.items === undefined) {
          continue
        }

        const firstRow = () =>
          shown("[role=treeitem]").find((row) => row.getBoundingClientRect().top >= box.top)

        let anchor = firstRow()

        for (let wait = 0; anchor === undefined && wait < 30; wait++) {
          await frame()
          anchor = firstRow()
        }

        if (anchor === undefined) {
          throw new Error(`No block appeared after landing at ${stop}`)
        }

        const before = anchor.getBoundingClientRect().top

        for (let wait = 0; wait < 30; wait++) {
          await frame()
        }

        if (!anchor.isConnected) {
          throw new Error(`The first visible block disappeared after landing at ${stop}`)
        }

        const after = anchor.getBoundingClientRect().top
        landings.push({
          gaps: shown(".seqno-gap, .seqno-journals-gap").length,
          filled: shown(run.items).length > 0,
          moved: Math.round(Math.abs(after - before)),
        })
      }

      return landings
    },
    { stops, items },
  )
}

export const landedWell = (stops: readonly number[]): readonly Landing[] =>
  stops.map(() => ({ gaps: 0, filled: true, moved: 0 }))
