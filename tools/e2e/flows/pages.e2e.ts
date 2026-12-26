import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { scrollToText } from "../design/seqno.ts"
import { appAvailable } from "../src/env.ts"
import { flingTo, landedWell } from "../src/fling.ts"
import { latePictures, longOutline } from "../src/long.ts"
import { fixtureGraph, seedOpfs } from "../src/opfs.ts"
import { awayAndBack, crawl, landsOn, topRow } from "../src/steady.ts"
import { expect, openDemo, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

const openShowcaseAt = async (page: Page, path: string) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, path)
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" })

const openWithPalette = async (page: Page, text: string, title: string) => {
  await page.keyboard.press("Control+k")
  await palette(page).getByRole("searchbox", { name: "Search" }).fill(text)
  await expect(palette(page).getByRole("option").first()).toHaveText(title)
  await page.keyboard.press("Enter")
  await expect(palette(page)).toHaveCount(0)
}

test("the palette opens a page, which lists the blocks linking to it by page", async ({ page }) => {
  await openShowcaseAt(page, "/")
  await openWithPalette(page, "garden plan", "Garden Plan")
  await expect(page).toHaveURL(/\/page\/garden%20plan$/u)
  const linked = page.getByRole("region", { name: /^Linked references/u })
  const groups = linked.getByRole("region")
  await expect(groups).toHaveCount(3)
  await expect(groups.nth(0)).toHaveAccessibleName("Oct 6th, 2026")
  await expect(groups.nth(1)).toHaveAccessibleName("Seed Inventory")
  await expect(groups.nth(2)).toContainText(
    "An alias reaches its page: Allotment is the Garden Plan.",
  )
  await linked.getByRole("button", { name: /^Linked references/u }).click()
  await expect(linked.getByRole("treeitem")).toHaveCount(0)
})

test("a page's address with capitals opens the page itself, at its lowercase address", async ({
  page,
}) => {
  await openShowcaseAt(page, "/page/Garden%20Plan")
  await expect(page).toHaveURL(/\/page\/garden%20plan$/u)
  await expect(page.getByRole("heading", { level: 1, name: "Garden Plan" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Click here to start writing" })).toHaveCount(0)
  await expect(page.getByRole("treeitem").first()).toBeVisible()
})

test("a plain mention shows up under unlinked references, folded until opened", async ({
  page,
}) => {
  await openShowcaseAt(page, "/page/reading%20list")
  await page.getByRole("treeitem").filter({ hasText: "Books to finish" }).first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" for the Garden Plan")
  await page.keyboard.press("Escape")
  await openWithPalette(page, "garden plan", "Garden Plan")
  const unlinked = page.getByRole("region", { name: "Unlinked references" })
  await expect(unlinked).toBeVisible()
  await expect(unlinked.getByRole("treeitem")).toHaveCount(0)
  await unlinked.getByRole("button", { name: "Unlinked references" }).click()
  await expect(unlinked.getByRole("treeitem").first()).toContainText(
    "Books to finish this autumn for the Garden Plan",
  )
})

test("clicking a page title renames the page", async ({ page }) => {
  await openShowcaseAt(page, "/page/sourdough")
  await page.getByRole("heading", { level: 1, name: "Sourdough" }).click()
  const title = page.getByRole("textbox", { name: "Page title" })
  await title.press("End")
  await title.pressSequentially(" starter")
  await title.press("Enter")
  await expect(page).toHaveURL(/\/page\/sourdough%20starter$/u)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sourdough starter")
})

test("renaming a page rewrites the links to it and keeps its references", async ({ page }) => {
  await openShowcaseAt(page, "/page/garden%20plan")
  const references = page.getByRole("region", { name: /^Linked references/u })
  await expect(references.getByRole("region")).toHaveCount(3)
  await page.getByRole("heading", { level: 1, name: "Garden Plan" }).click()
  const title = page.getByRole("textbox", { name: "Page title" })
  await title.press("End")
  await title.pressSequentially(" X")
  await title.press("Enter")
  await expect(page).toHaveURL(/\/page\/garden%20plan%20x$/u)
  await expect(references.getByRole("region")).toHaveCount(3)
  await expect(references).toContainText("compost bay for the Garden Plan X")
  await page.keyboard.press("g")
  await page.keyboard.press("a")
  const names = page.getByRole("table", { name: "All pages" }).locator("tbody tr td:nth-child(2)")
  await expect(names.filter({ hasText: /^Garden Plan/u })).toHaveText(["Garden Plan X"])
})

test("all pages hides journals, sorts by title and filters", async ({ page }) => {
  await openShowcaseAt(page, "/all-pages")
  const table = page.getByRole("table", { name: "All pages" })
  const names = table.locator("tbody tr td:nth-child(2)")
  await expect(names.first()).toBeVisible()
  await page.getByRole("button", { name: "Include journals" }).click()
  await table.getByRole("button", { name: "Page name" }).click()
  await expect(names).toHaveText([
    "design",
    "Garden Plan",
    "greenhouse",
    "projects/Greenhouse",
    "Reading List",
    "Seed Inventory",
    "Showcase",
    "Sourdough",
    "visual check",
  ])
  await page.getByRole("button", { name: "Search pages" }).click()
  await page.getByRole("searchbox", { name: "Search pages" }).fill("gar")
  await expect(names).toHaveText(["Garden Plan"])
})

test("a page created from the palette opens with the caret in its first block", async ({
  page,
  seqno,
}) => {
  await openShowcaseAt(page, "/")
  await page.keyboard.press("Control+k")
  await palette(page).getByRole("searchbox", { name: "Search" }).fill("Potting Bench")
  await expect(palette(page).getByRole("option").first()).toContainText("Create page")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/page\/potting%20bench$/u)
  await expect(seqno.editor).toBeFocused()
  await page.keyboard.type("typed")
  await expect(seqno.editor).toHaveText("typed")
})

test("# suggests a tag that exists only as a tag, and search finds it", async ({ page }) => {
  await openShowcaseAt(page, "/page/reading%20list")
  await page.getByRole("treeitem").filter({ hasText: "Books to finish" }).first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" #gre")
  const popup = page.getByRole("listbox", { name: "Search for a tag" })
  await expect(popup.getByRole("option", { selected: true })).toHaveText("greenhouse")
  await expect(popup.getByRole("option").nth(1)).toHaveText("New tag gre")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Control+k")
  await palette(page).getByRole("searchbox", { name: "Search" }).fill("greenhouse")
  await expect(palette(page).getByRole("option").first()).toHaveText("greenhouse")
  await expect(palette(page).getByText("Create page")).toHaveCount(0)
})

test("a block's properties are edited as key:: value lines", async ({ page, seqno }) => {
  await openShowcaseAt(page, "/page/showcase")
  await scrollToText(page, "Tomato bed", 100)
  const row = page.getByRole("treeitem").filter({ hasText: "Tomato bed" }).first()
  await row.getByText("Tomato bed").first().click()
  await expect(seqno.editor).toContainText("variety:: San Marzano")
  await page.keyboard.press("ControlOrMeta+End")
  await page.keyboard.press("Shift+Enter")
  await page.keyboard.type("watered:: daily")
  await page.keyboard.press("Escape")
  await expect(row.locator(".seqno-attr").filter({ hasText: "watered" })).toHaveText(
    "watered:daily",
  )
  await expect(row.locator(".seqno-attr").filter({ hasText: "variety" })).toHaveText(
    "variety:San Marzano",
  )
})

test("properties keep the file's order, and new ones go last", async ({ page, seqno }) => {
  await openShowcaseAt(page, "/page/showcase")
  await scrollToText(page, "Tomato bed", 100)
  const row = page.getByRole("treeitem").filter({ hasText: "Tomato bed" }).first()
  const keys = row.locator(".seqno-attr .seqno-attr-key")
  await expect(keys).toHaveText(["variety", "location", "sown", "plants"])
  await row.getByText("Tomato bed").first().click()
  await expect(seqno.editor).toHaveText(
    "Tomato bedvariety:: San Marzanolocation:: [[projects/Greenhouse]]sown:: [[Oct 4th, 2026]]plants:: 6",
  )
  await page.keyboard.press("ControlOrMeta+End")

  for (const line of ["zeta:: 1", "alpha:: 2", "mid:: 3", "beta:: 4"]) {
    await page.keyboard.press("Shift+Enter")
    await page.keyboard.type(line, { delay: 120 })
  }

  await page.keyboard.press("Escape")
  await expect(keys).toHaveText([
    "variety",
    "location",
    "sown",
    "plants",
    "zeta",
    "alpha",
    "mid",
    "beta",
  ])
  await page.getByRole("link", { name: "Kitchen Sink" }).first().scrollIntoViewIfNeeded()
  await expect(page.getByLabel("Page properties").getByRole("term")).toHaveText([
    "alias",
    "tags",
    "type",
    "description",
  ])
})

test("Shift+Enter in the palette opens the result in the right sidebar", async ({ page }) => {
  await openShowcaseAt(page, "/")
  await page.keyboard.press("Control+k")
  await palette(page).getByRole("searchbox", { name: "Search" }).fill("seed inventory")
  await expect(palette(page).getByRole("option").first()).toHaveText("Seed Inventory")
  await page.keyboard.press("Shift+Enter")
  await expect(page.getByRole("complementary", { name: "Right sidebar" })).toContainText(
    "Tomato, San Marzano",
  )
})

test("the journals list mounts only the days near the screen, from the newest to the oldest", async ({
  page,
}) => {
  const folder = await mkdtemp(join(tmpdir(), "seqno-journals-"))
  await mkdir(join(folder, "journals"))
  await Promise.all(
    Array.from({ length: 60 }, async (_, day) => {
      const date = new Date(Date.UTC(2025, 0, day + 1))
      const name = date.toISOString().slice(0, 10).replaceAll("-", "_")

      await writeFile(join(folder, "journals", `${name}.md`), `- day ${day + 1}\n`)
    }),
  )
  await seedOpfs(page, folder, ["graphs", "demo"])
  await rm(folder, { recursive: true })
  await openDemo(page)
  const days = page.getByRole("article")
  await expect(days.nth(1)).toHaveAccessibleName("Mar 1st, 2025")
  expect(await days.count()).toBeLessThan(20)
  const oldest = page.getByRole("article", { name: "Jan 1st, 2025", exact: true })
  await expect(async () => {
    await page.mouse.move(700, 500)
    await page.mouse.wheel(0, 4000)
    await expect(oldest).toBeInViewport({ timeout: 500 })
  }).toPass()
  await expect(oldest.getByRole("treeitem")).toHaveText(["day 1"])
  await expect(page.getByRole("article", { name: "Mar 1st, 2025", exact: true })).toHaveCount(0)
  expect(await days.count()).toBeLessThan(20)
})

test("a fast fling through the developer graph's journals lands on days wherever it stops", async ({
  page,
}) => {
  await openDemo(page, "/", "Developer graph")
  await expect(page.getByRole("article").first().getByRole("treeitem").first()).toBeVisible()
  const stops = [0.85, 0.3, 0.97, 0.55, 0.05]
  expect(await flingTo(page, stops, ".seqno-journal")).toEqual(landedWell(stops))
})

test("a new linked reference above the journal being read leaves its first block in place", async ({
  page,
}) => {
  const folder = await mkdtemp(join(tmpdir(), "seqno-journal-refs-"))
  await mkdir(join(folder, "journals"))
  await writeFile(join(folder, "journals", "2025_01_03.md"), "- an entry\n".repeat(16))
  await writeFile(join(folder, "journals", "2025_01_02.md"), "- reading here\n")
  await writeFile(join(folder, "journals", "2025_01_01.md"), "- add a reference\n")
  await seedOpfs(page, folder, ["graphs", "demo"])
  await rm(folder, { recursive: true })
  await openDemo(page)
  const other = await page.context().newPage()
  await other.goto("/page/jan%201st%2C%202025")
  await other.getByText("add a reference", { exact: true }).click()
  await other.keyboard.press("End")
  await scrollToText(page, "reading here", 175)
  const row = page.getByRole("treeitem").filter({ hasText: "reading here" })
  await expect(row).toBeInViewport()
  const top = async () => await row.evaluate((element) => element.getBoundingClientRect().top)
  const before = await top()
  await other.keyboard.insertText(" [[Jan 3rd, 2025]]")
  await other.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: /^Linked references/u })).toContainText(
    "add a reference",
  )
  expect(await top()).toBe(before)
})

const openLongDay = async (page: Page) => {
  const folder = await mkdtemp(join(tmpdir(), "seqno-long-day-"))
  await mkdir(join(folder, "journals"))
  await writeFile(join(folder, "journals", "2025_01_02.md"), "- the day after\n")
  await writeFile(join(folder, "journals", "2025_01_01.md"), longOutline(3000))
  await writeFile(join(folder, "journals", "2024_12_31.md"), "- the day before\n")
  await seedOpfs(page, folder, ["graphs", "demo"])
  await rm(folder, { recursive: true })
  await latePictures(page)
  await openDemo(page)
  const day = page.getByRole("article", { name: "Jan 1st, 2025", exact: true })
  await expect(day.getByRole("treeitem").first()).toHaveText(/^row 1 /u)

  return day
}

test("a long journal day mounts only the rows near the screen, and a fling through it lands on rows", async ({
  page,
}) => {
  const day = await openLongDay(page)
  expect(await day.getByRole("treeitem").count()).toBeLessThan(100)
  const stops = [0.85, 0.3, 0.97, 0.55, 0.05]
  expect(await flingTo(page, stops, "[role=treeitem]")).toEqual(landedWell(stops))
  expect(await day.getByRole("treeitem").count()).toBeLessThan(100)
})

test("the keyboard walks a long journal day, and Mod+Shift+A selects all of it", async ({
  page,
}) => {
  const day = await openLongDay(page)
  await day
    .getByRole("treeitem")
    .filter({ hasText: /^row 2 and more$/u })
    .click()
  await page.keyboard.press("Escape")

  for (let step = 0; step < 80; step++) {
    await page.keyboard.press("ArrowDown")
  }

  const selected = day.locator("[role=treeitem][aria-selected=true]")
  await expect(selected).toHaveText(/^row 82 /u)
  await expect(selected).toBeInViewport()
  await page.keyboard.press("ControlOrMeta+Shift+a")
  const last = day.getByRole("treeitem").filter({ hasText: /^row 3000 /u })
  await expect(last).toHaveAttribute("aria-selected", "true")
  await expect(last).toBeInViewport()
})

test("Back returns to the same row of a long journal day after a fling past slow pictures", async ({
  page,
}) => {
  await openLongDay(page)

  for (const stop of [0.3, 0.7]) {
    await flingTo(page, [0.9, 0.1, stop], "[role=treeitem]")
    await page.waitForTimeout(1000)
    const before = await topRow(page)
    expect(before).toMatch(/^row \d+/u)
    await awayAndBack(page)
    await landsOn(page, before)
  }
})

const notesOf = (day: number) =>
  Array.from({ length: 3 + (day % 6) }, (_, n) => `- day ${day + 1} note ${n + 1}`).join("\n")

const openDays = async (page: Page) => {
  const folder = await mkdtemp(join(tmpdir(), "seqno-days-"))
  await mkdir(join(folder, "journals"))
  await Promise.all(
    Array.from({ length: 20 }, async (_, day) => {
      const name = `2025_01_${String(day + 1).padStart(2, "0")}.md`
      const body = day % 10 === 2 ? longOutline(1000, { pictures: false }) : notesOf(day)

      await writeFile(join(folder, "journals", name), `${body}\n`)
    }),
  )
  await seedOpfs(page, folder, ["graphs", "demo"])
  await rm(folder, { recursive: true })
  await openDemo(page)
  await expect(page.getByRole("article").first().getByRole("treeitem").first()).toBeVisible()
}

test("scrolling back up the journals past days that scrolled away keeps the top row still", async ({
  page,
}) => {
  await openDays(page)
  expect((await crawl(page, 400)).moved).toEqual([])
  const up = await crawl(page, -400)
  expect(up.moved).toEqual([])
  expect(up.checked).toBeGreaterThan(100)
})

test("the header menu exports the page as markdown and opens Settings", async ({ page }) => {
  await openShowcaseAt(page, "/page/garden%20plan")
  await page.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Export page" }).click()
  const text = page.getByRole("dialog", { name: "Export" }).getByRole("textbox")
  await expect(text).toHaveValue(/^ {2}alias:: Allotment\n {2}plot:: 14B\n {2}\n- Beds run north/u)
  await expect(text).toHaveValue(/\n\t- Garlic along the fence/u)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Settings" }).click()
  const settings = page.getByRole("dialog", { name: "Settings" })
  await expect(settings.getByRole("radio", { name: "system" })).toBeVisible()
  await expect(settings).toBeFocused()
  await settings.getByRole("tab", { name: "Keymap" }).click()
  await expect(settings.getByText("Toggle the left sidebar")).toBeVisible()
})

test("g s opens the searchable keymap, and Help lists it in the right sidebar", async ({
  page,
}) => {
  await openShowcaseAt(page, "/")
  await page.getByRole("main").getByRole("tree").first().waitFor()
  await page.keyboard.type("gs")
  const settings = page.getByRole("dialog", { name: "Settings" })
  await expect(settings.getByRole("tab", { name: "Keymap" })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await settings.getByRole("searchbox", { name: "Search shortcuts" }).fill("block up")
  await expect(settings.getByRole("listitem")).toHaveText([/^Move block up/u])
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Help" }).click()
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click()
  const sidebar = page.getByRole("complementary", { name: "Right sidebar" })
  await expect(sidebar.getByRole("button", { name: "Keyboard shortcuts" })).toBeVisible()
  await expect(sidebar.getByRole("region", { name: "Editing" })).toContainText("Bold")
})

test("page properties are edited as key:: value lines too", async ({ page }) => {
  await openShowcaseAt(page, "/page/garden%20plan")
  await page.getByRole("definition").filter({ hasText: "14B" }).click()
  const editor = page.getByRole("textbox").first()
  await expect(editor).toContainText("plot:: 14B")
  await page.keyboard.press("ControlOrMeta+End")
  await page.keyboard.press("Enter")
  await page.keyboard.type("zone:: south")
  await page.keyboard.press("Escape")
  const properties = page.getByLabel("Page properties")
  await expect(properties.getByRole("term")).toHaveCount(3)
  await expect(properties.locator(".seqno-property").filter({ hasText: "zone" })).toHaveText(
    "zonesouth",
  )
})

test("page property values render links and markdown like block properties", async ({ page }) => {
  const folder = await mkdtemp(join(tmpdir(), "seqno-page-properties-"))
  await mkdir(join(folder, "pages"))
  await writeFile(
    join(folder, "pages", "Raised beds.md"),
    [
      "type:: [[project]]",
      "tags:: [[history]], garden",
      "guide:: [RHS](https://www.rhs.org.uk) on **raised beds**",
      "",
      "- Two beds by the fence",
      "",
    ].join("\n"),
  )
  await seedOpfs(page, folder, ["graphs", "demo"])
  await rm(folder, { recursive: true })
  await openDemo(page, "/page/raised%20beds")
  const properties = page.getByLabel("Page properties")
  await expect(properties.getByRole("definition")).toHaveText([
    "project",
    "history, garden",
    "RHS on raised beds",
  ])
  await expect(properties.getByRole("link", { name: "RHS" })).toHaveAttribute(
    "href",
    "https://www.rhs.org.uk",
  )
  await expect(properties.locator("strong")).toHaveText("raised beds")
  await properties.getByRole("link", { name: "project" }).click()
  await expect(page).toHaveURL(/\/page\/project$/u)
  await page.goBack()
  await properties.getByRole("link", { name: "garden" }).click()
  await expect(page).toHaveURL(/\/page\/garden$/u)
})

test("Add to Favorites lists the page in the sidebar and leaves its file alone", async ({
  page,
}) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await page.evaluate(() => {
    localStorage.setItem("seqno.leftSidebar", "true")
  })
  await openDemo(page, "/page/reading%20list")
  await page.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Add to Favorites" }).click()
  const sidebar = page.getByRole("complementary", { name: "Left sidebar" })
  const favorites = sidebar.getByRole("region", { name: "Favorites" })
  await expect(favorites.getByRole("link")).toHaveText(["Reading List"])
  await page.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Export page" }).click()
  const text = page.getByRole("dialog", { name: "Export" }).getByRole("textbox")
  await expect(text).not.toHaveValue(/favorite/u)
  await page.keyboard.press("Escape")
  await page.reload()
  await expect(favorites.getByRole("link")).toHaveText(["Reading List"])
  await page.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Unfavorite" }).click()
  await expect(favorites.getByRole("link")).toHaveCount(0)
})
