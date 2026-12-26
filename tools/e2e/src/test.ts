import { expect, test as base } from "@playwright/test"
import type { CDPSession, Page } from "@playwright/test"
import { journalTitle } from "./journal.ts"
import { watchWorkerErrors } from "./worker-errors.ts"

export { expect } from "@playwright/test"

export const saved = async (page: Page, timeout = 5000) => {
  await expect(page.locator("[data-save-state]")).toHaveAttribute("data-save-state", "saved", {
    timeout,
  })
}

export const todayOn = (page: Page) =>
  page.getByRole("article", { name: journalTitle(new Date()), exact: true })

const hintKeys = [
  "contents",
  "graph-menu:demo",
  "graph-menu:developer",
  "page-link",
  "shift-click",
  "references",
  "search",
]

export const openDemo = async (page: Page, path = "/", graph = "Getting started") => {
  await page.goto(path)
  await page.getByRole("button", { name: graph, exact: true }).click()
  await expect(page.getByRole("main")).not.toBeEmpty()
}

export const restOfToday = [
  "Scroll down for the days before today. This graph is a sample to explore: two weeks of notes on a small vegetable garden, with recipes, projects and a Reading list along the way.",
  "Rain all morning, so no watering today. The lettuce seedlings go into bed 2 later this week.",
]

const seqno = (page: Page) => ({
  today: todayOn(page),
  editor: page.getByRole("treeitem").getByRole("textbox"),
  openDemoGraph: async () => {
    await openDemo(page)
  },
  saved: async () => {
    await saved(page)
  },
})

export const test = base.extend<{
  seqno: ReturnType<typeof seqno>
  workers: { session: CDPSession; errors: string[] }
  hints: boolean
  onboarded: boolean
}>({
  hints: [false, { option: true }],
  onboarded: [true, { option: true }],
  workers: async ({ browser }, provide) => {
    const session = await browser.newBrowserCDPSession()
    const errors: string[] = []

    try {
      await provide({ session, errors })
    } finally {
      await session.detach()
    }

    expect(errors, "uncaught errors in a SharedWorker").toEqual([])
  },
  page: async ({ page, hints, onboarded, workers }, provide) => {
    if (onboarded) {
      await page.addInitScript(() => {
        if (window.top !== window) {
          return
        }

        for (const key of ["seqno.onboardingWhiteboard", "seqno.whiteboardTour"]) {
          if (localStorage.getItem(key) === null) {
            localStorage.setItem(key, "true")
          }
        }
      })
    }

    if (!hints) {
      await page.addInitScript((keys) => {
        if (window.top === window && localStorage.getItem("seqno.dismissedHints") === null) {
          localStorage.setItem("seqno.dismissedHints", JSON.stringify(keys))
        }
      }, hintKeys)
    }

    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await watchWorkerErrors(workers.session, page, workers.errors)
    await provide(page)
    expect(errors, "uncaught errors in the page").toEqual([])
  },
  seqno: async ({ page }, provide) => {
    await provide(seqno(page))
  },
})
