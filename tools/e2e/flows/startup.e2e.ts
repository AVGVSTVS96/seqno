import { rm } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { materializeShowcase } from "../design/showcase.ts"
import { fixtureGraph, seedOpfs } from "../src/opfs.ts"
import { expect, openDemo, test } from "../src/test.ts"

declare global {
  interface Window {
    heard?: string[]
  }
}

for (const feature of ["showDirectoryPicker", "SharedWorker", "storage", "locks"]) {
  test(`an unsupported browser without ${feature} gets links to Chrome and Edge`, async ({
    page,
  }) => {
    await page.addInitScript((name) => {
      const target = name === "storage" || name === "locks" ? navigator : window
      Object.defineProperty(target, name, { value: undefined })
    }, feature)
    await page.goto("page/garden%20plan")
    const notice = page.getByRole("main")
    await expect(
      notice.getByRole("heading", { name: "This browser can’t run seqno" }),
    ).toBeVisible()
    await expect(notice.getByRole("link", { name: "Google Chrome" })).toHaveAttribute(
      "href",
      "https://www.google.com/chrome/",
    )
    await expect(notice.getByRole("link", { name: "Microsoft Edge" })).toHaveAttribute(
      "href",
      "https://www.microsoft.com/edge",
    )
    expect(
      await page.evaluate(async () => await navigator.serviceWorker.getRegistrations()),
    ).toEqual([])
  })
}

const beds = "Beds run north to south so neither row shades the other."

const showsPages = async (page: Page, count: string) => {
  await page.goto("/all-pages")
  await expect(page.locator(".seqno-view-count")).toHaveText(count)
}

test("the app opens the last graph on every load and a reload keeps the route", async ({
  page,
}) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, "/page/garden%20plan")
  const title = page.getByRole("main").getByRole("heading", { level: 1, name: "Garden Plan" })
  await expect(title).toBeVisible()
  await expect(page).toHaveTitle("Garden Plan")
  await page.reload()
  await expect(title).toBeVisible()
  await expect(page).toHaveURL(/\/page\/garden%20plan$/u)
  await expect(page.getByRole("heading", { name: "Welcome to seqno" })).toHaveCount(0)
})

test("all graphs is a page in the shell, reached from the graph switcher", async ({ page }) => {
  await openDemo(page)
  await page.getByRole("button", { name: "Toggle left sidebar" }).click()
  await page.getByRole("button", { name: "Getting started" }).click()
  await page.getByRole("menuitem", { name: "All graphs" }).click()
  await expect(page).toHaveURL(/\/graphs$/u)
  const main = page.getByRole("main")
  await expect(main.getByRole("heading", { level: 1, name: "All graphs" })).toBeVisible()
  await expect(main.getByRole("button", { name: "Getting started", exact: true })).toBeVisible()
  await expect(main.getByText(/^Last opened at: /u)).toBeVisible()
  await expect(page.getByRole("banner")).toBeVisible()
})

const indexFiles = async (page: Page) =>
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const folder = await root.getDirectoryHandle("indexes", { create: true })
    const names: string[] = []

    for await (const name of folder.keys()) {
      names.push(name)
    }

    return names.toSorted()
  })

test("removing a graph from the list deletes its search index and any index no listed graph owns", async ({
  page,
}) => {
  await openDemo(page)
  await page.reload()
  await expect.poll(async () => await indexFiles(page)).toEqual(["demo.sqlite"])
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const folder = await root.getDirectoryHandle("indexes")
    await Promise.all(
      ["kept.sqlite", "gone.sqlite"].map(async (name) => {
        const writable = await (await folder.getFileHandle(name, { create: true })).createWritable()
        await writable.write("index")
        await writable.close()
      }),
    )
    const opening = indexedDB.open("seqno", 1)
    await new Promise((resolve) => {
      opening.addEventListener("success", resolve)
    })

    const adding = opening.result
      .transaction("graphs", "readwrite")
      .objectStore("graphs")
      .put({ _tag: "OpfsGraph", name: "kept" })

    await new Promise((resolve) => {
      adding.addEventListener("success", resolve)
    })
  })
  await page.goto("/graphs")
  await page.getByRole("button", { name: "Actions for Getting started" }).click()
  await page.getByRole("menuitem", { name: "Remove from the list" }).click()
  await expect(
    page.getByRole("main").getByRole("button", { name: "Getting started", exact: true }),
  ).toHaveCount(0)
  await expect.poll(async () => await indexFiles(page)).toEqual(["kept.sqlite"])
})

test("Ctrl+Z after a reload undoes only the last edit", async ({ page, seqno }) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, "/all-pages")
  await showsPages(page, "14")
  await page.goto("/page/garden%20plan")
  await page.reload()
  await page.getByRole("treeitem").filter({ hasText: beds }).first().getByText(beds).click()
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await expect(seqno.editor).toHaveText(`${beds}!`)
  await page.keyboard.press("ControlOrMeta+z")
  await expect(seqno.editor).toHaveText(beds)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("main").getByRole("heading", { name: "Garden Plan" })).toBeVisible()
  await seqno.saved()
  await page.reload()
  await showsPages(page, "14")
})

test("Back returns to the same scroll position in the journals", async ({ page }) => {
  const showcase = await materializeShowcase(new Date())
  await seedOpfs(page, showcase, ["graphs", "demo"])
  await rm(showcase, { recursive: true })
  await openDemo(page)
  const main = page.getByRole("main")
  await expect(main.getByRole("article").nth(2)).toBeVisible()
  await main.evaluate(async (element) => {
    const scrolled = new Promise<void>((resolve) => {
      element.addEventListener(
        "scrollend",
        () => {
          resolve()
        },
        { once: true },
      )
    })

    element.scrollTo({ top: 450, behavior: "instant" })
    await scrolled
  })
  await main.getByRole("link", { name: "Reading List" }).click()
  await expect(page).toHaveURL(/\/page\//u)
  await page.goBack()
  await expect(main.getByRole("article").nth(2)).toBeVisible()
  await expect.poll(async () => await main.evaluate((element) => element.scrollTop)).toBe(450)
})

test("embedded, the app hands the page around it only the Escapes it doesn't use", async ({
  page,
  baseURL,
}) => {
  const parent = new URL("/embedding-page", baseURL).href
  await page.route(parent, async (route) => {
    await route.fulfill({
      contentType: "text/html",
      body: `<script>heard = []; addEventListener("message", (event) => heard.push(event.data.type))</script>
        <iframe src="/?embed" style="width: 1200px; height: 800px"></iframe>`,
    })
  })
  await page.goto(parent)
  const heard = async () => await page.evaluate(() => window.heard)
  await expect.poll(heard).toEqual(["seqno:ready"])
  const app = page.frameLocator("iframe")
  await app.getByRole("treeitem").getByText("Open Getting started").click()
  await expect(app.getByRole("treeitem").getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(app.getByRole("treeitem").getByRole("textbox")).toHaveCount(0)
  await expect(app.getByRole("treeitem", { selected: true })).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(app.getByRole("treeitem", { selected: true })).toHaveCount(0)
  await page.keyboard.press("Control+k")
  await expect(app.getByRole("dialog", { name: "Search" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(app.getByRole("dialog", { name: "Search" })).toBeHidden()
  await page.keyboard.press("Escape")
  await expect.poll(heard).toEqual(["seqno:ready", "seqno:escape"])
})
