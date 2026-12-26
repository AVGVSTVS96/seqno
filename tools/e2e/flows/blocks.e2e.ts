import type { Page } from "@playwright/test"
import { scrollToText } from "../design/seqno.ts"
import { appAvailable } from "../src/env.ts"
import { flingTo, landedWell } from "../src/fling.ts"
import { openLongPage } from "../src/long.ts"
import { fixtureGraph, seedOpfs } from "../src/opfs.ts"
import { awayAndBack, crawl, landsOn, topRow } from "../src/steady.ts"
import { expect, openDemo, restOfToday, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

const openShowcase = async (page: Page, path: string) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, path)
}

const rowWith = (page: Page, text: string) =>
  page
    .getByRole("main")
    .getByRole("treeitem")
    .filter({ hasText: new RegExp(`^${text}`, "u") })
    .first()

test("right-clicking a bullet selects the block and opens its menu", async ({ page }) => {
  await openShowcase(page, "/page/garden%20plan")
  const winter = rowWith(page, "Winter")
  const bullet = await winter.getByRole("button", { name: "Zoom into block" }).first().boundingBox()
  const pointer = { x: (bullet?.x ?? 0) + 8, y: (bullet?.y ?? 0) + 8 }
  await page.mouse.click(pointer.x, pointer.y, { button: "right" })
  const menu = page.getByRole("menu", { name: "Block actions" })
  await expect(menu).toBeVisible()
  await menu.evaluate(
    async (element) =>
      await Promise.all(element.getAnimations().map(async (animation) => await animation.finished)),
  )
  const box = await menu.boundingBox()
  expect([(box?.x ?? 0) - pointer.x, (box?.y ?? 0) - pointer.y]).toEqual([-139, 5])
  await expect(winter).toHaveAttribute("aria-selected", "true")
  await menu.getByRole("button", { name: "yellow background" }).click()
  await expect(menu).toHaveCount(0)
  await expect(winter.locator(".seqno-block-bg").first()).toHaveText("Winter")
  await winter.getByRole("button", { name: "Zoom into block" }).first().click({ button: "right" })
  await menu.getByRole("button", { name: "Heading 2" }).click()
  await expect(winter.getByRole("heading", { level: 2, name: "Winter" })).toBeVisible()
  await winter.getByRole("button", { name: "Zoom into block" }).first().click({ button: "right" })
  await menu.getByRole("menuitem", { name: "Collapse all" }).click()
  await expect(winter).toHaveAttribute("aria-expanded", "false")
  await winter.getByRole("button", { name: "Zoom into block" }).first().click({ button: "right" })
  await menu.getByRole("menuitem", { name: /^Delete selected blocks/u }).click()
  await expect(rowWith(page, "Winter")).toHaveCount(0)
})

test("pasting a markdown outline into an empty block makes the blocks", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await openDemo(page)
  const today = page.getByRole("main").getByRole("article").first()
  await today.getByRole("treeitem").first().click()
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("- pasted one\n  - pasted child\n- pasted two")
  })
  await page.keyboard.press("ControlOrMeta+v")
  await page.keyboard.press("Escape")
  await expect(today.getByRole("treeitem")).toHaveText([
    "Welcome to the seqno demo graph",
    "pasted one",
    "pasted child",
    "pasted two",
    "Open Getting started to see how pages link",
    ...restOfToday,
  ])
  await expect(today.getByRole("treeitem", { level: 2 })).toHaveText(["pasted child"])
})

test("resting on a page ref previews the page, and leaving closes it", async ({ page }) => {
  await openShowcase(page, "/")
  const ref = page.getByRole("main").getByRole("link", { name: "Garden Plan" }).first()
  await ref.hover()
  const preview = page.getByRole("dialog", { name: "Preview" })
  await expect(preview).toBeVisible({ timeout: 3000 })
  await expect(preview).toContainText("Garden Plan")
  await expect(preview.getByRole("treeitem").first()).toHaveText(
    "Beds run north to south so neither row shades the other.",
  )
  await page.mouse.move(1200, 860)
  await expect(preview).toHaveCount(0, { timeout: 3000 })
})

test("clicking into a code block edits the code in place", async ({ page }) => {
  await openShowcase(page, "/page/showcase")
  await scrollToText(page, "def water", 120)
  const block = page.locator(".seqno-codeblock").filter({ hasText: "def water" })
  const before = await block.boundingBox()
  await block.getByText("for bed in beds:").click()
  await expect(block.locator(".cm-editor")).toBeVisible()
  expect((await block.boundingBox())?.height).toBe(before?.height)
  await page.keyboard.press("End")
  await page.keyboard.type("  # every bed")
  await page.keyboard.press("Escape")
  await expect(block.locator(".cm-editor")).toHaveCount(0)
  await expect(block).toContainText("for bed in beds:  # every bed")
})

test("clicking under the last block adds a block and edits it", async ({ page, seqno }) => {
  await openShowcase(page, "/page/garden%20plan")

  const strip = page
    .getByRole("article", { name: "Garden Plan" })
    .getByRole("button", { name: "Add a block" })

  await expect(strip).toHaveCSS("opacity", "0")
  await strip.hover()
  await expect(strip).toHaveCSS("opacity", "0.5")
  await strip.click()
  await expect(seqno.editor).toHaveText("")
  await page.keyboard.type("Autumn")
  await page.keyboard.press("Escape")
  const tree = page.getByRole("main").getByRole("tree").first()
  await expect(tree.getByRole("treeitem", { level: 1 }).last()).toHaveText(/^Autumn/u)
})

test("a block's reference count opens the blocks that reference it, open when zoomed in", async ({
  page,
}) => {
  await openShowcase(page, "/page/showcase")
  await scrollToText(page, "Water in the morning", 100)
  const rule = rowWith(page, "Water in the morning")
  const count = rule.getByRole("button", { name: "2 references" }).first()
  const panel = rule.getByRole("region", { name: "Block references" }).first()
  await count.click()
  await expect(count).toHaveAttribute("aria-expanded", "true")
  await expect(panel.getByRole("region")).toHaveAccessibleName("Showcase")
  await expect(panel.getByRole("navigation", { name: "Parent blocks" })).toHaveText([
    "References",
    "ReferencesThe same rule, embedded:",
  ])
  await expect(panel.getByRole("treeitem").first()).toHaveText(
    /^The rule above, by reference: Water in the morning, never at night\./u,
  )
  await count.click()
  await expect(panel).toHaveCount(0)
  await rule.getByRole("button", { name: "Zoom into block" }).first().click()
  await expect(
    rowWith(page, "Water in the morning").getByRole("region", { name: "Block references" }).first(),
  ).toBeVisible()
})

test("hovering an image shows its actions, and the corner resizes it for good", async ({
  page,
  seqno,
}) => {
  await openShowcase(page, "/page/showcase")
  await scrollToText(page, "Plant the tree", 400)
  const frame = page.getByRole("main").locator(".seqno-image-frame").first()
  await frame.hover()
  await page.getByRole("button", { name: "Maximize image" }).click()
  const viewer = page.getByRole("dialog", { name: "Greenhouse sketch" })
  await expect(viewer).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(viewer).toHaveCount(0)
  const box = await frame.boundingBox()

  const corner = {
    x: (box?.x ?? 0) + (box?.width ?? 0) - 3,
    y: (box?.y ?? 0) + (box?.height ?? 0) - 3,
  }

  await page.mouse.move(corner.x, corner.y)
  await page.mouse.down()
  await page.mouse.move(corner.x - 100, corner.y - 40, { steps: 5 })
  await page.mouse.up()
  await expect(frame).toHaveCSS("width", "380px")
  await expect(frame).toHaveCSS("height", "200px")
  await seqno.saved()
  await page.reload()
  await scrollToText(page, "Plant the tree", 400)
  const image = frame.getByRole("img", { name: "Greenhouse sketch" })
  await expect(image).toHaveCSS("width", "380px")
  await expect(image).toHaveCSS("height", "200px")
  await image.click()
  await expect(seqno.editor).toHaveText(
    "![Greenhouse sketch](../assets/greenhouse-sketch.svg){:height 200, :width 380}",
  )
  await page.keyboard.press("Escape")

  const row = page
    .getByRole("main")
    .getByRole("treeitem")
    .filter({ has: page.locator(".seqno-image-frame") })
    .first()

  await row.locator(".seqno-image-frame").hover()
  await row.getByRole("button", { name: "Delete image" }).click()
  await expect(page.getByRole("main").locator(".seqno-image-frame")).toHaveCount(0)
})

test("a fast fling through a long page lands on rows wherever it stops", async ({ page }) => {
  await openLongPage(page)
  const stops = [0.85, 0.3, 0.97, 0.55, 0.05]
  expect(await flingTo(page, stops, "[role=treeitem]")).toEqual(landedWell(stops))
})

test("scrolling back up a long page past slow pictures keeps the top row still", async ({
  page,
}) => {
  await openLongPage(page)
  await flingTo(page, [1], "[role=treeitem]")
  await crawl(page, -70, 15_000)
  await flingTo(page, [1], "[role=treeitem]")
  const up = await crawl(page, -400, 15_000)
  expect(up.moved).toEqual([])
  expect(up.checked).toBeGreaterThan(10)
})

test("Back returns to the same row of a long page after a fling past slow pictures", async ({
  page,
}) => {
  await openLongPage(page)

  for (const stop of [0.3, 0.7]) {
    await flingTo(page, [0.9, 0.1, stop], "[role=treeitem]")
    await page.waitForTimeout(1000)
    const before = await topRow(page)
    expect(before).toMatch(/^row \d+/u)
    await awayAndBack(page)
    await landsOn(page, before)
  }
})

test("Back returns to the same row of a long page after the window gets narrower", async ({
  page,
}) => {
  await openLongPage(page)
  await flingTo(page, [0.9, 0.1, 0.5], "[role=treeitem]")
  await page.waitForTimeout(1000)
  const before = await topRow(page)
  await awayAndBack(page, async () => {
    await page.setViewportSize({ width: 900, height: 720 })
  })
  await landsOn(page, before)
})

test("Back returns to the same row of a long page after 21 other pages", async ({ page }) => {
  const stops = Array.from({ length: 21 }, (_, n) => `stop ${n + 1}`)
  await openLongPage(page, stops)
  await flingTo(page, [0.9, 0.1, 0.5], "[role=treeitem]")
  await page.waitForTimeout(1000)
  const before = await topRow(page)
  const palette = page.getByRole("dialog", { name: "Search" })
  const firstRow = page.getByRole("main").getByRole("treeitem").first()

  for (const stop of stops) {
    await page.keyboard.press("ControlOrMeta+k")
    await palette.getByRole("searchbox", { name: "Search" }).fill(stop)
    await expect(palette.getByRole("option").first()).toHaveText(stop)
    await page.keyboard.press("Enter")
    await expect(firstRow).toHaveText(stop)
  }

  for (const stop of stops.toReversed().slice(1)) {
    await page.goBack()
    await expect(firstRow).toHaveText(stop)
  }

  await page.goBack()
  await landsOn(page, before)
})

test("a long page fills the view when a scroll lands just as the rows catch up", async ({
  page,
}) => {
  await openShowcase(page, "/page/showcase")
  const outline = page.getByRole("main").getByRole("tree").first()

  const gapsInView = async () =>
    await outline.evaluate(
      (tree) =>
        [...tree.querySelectorAll(":scope > .seqno-gap")].filter((gap) => {
          const box = gap.getBoundingClientRect()

          return box.bottom > 0 && box.top < window.innerHeight
        }).length,
    )

  await expect.poll(gapsInView).toBe(0)
  await outline.evaluate(async (tree) => {
    await new Promise<void>((resolve) => {
      const main = tree.closest("main")

      const lastGap = () =>
        [...tree.querySelectorAll(":scope > .seqno-gap")].at(-1)?.getBoundingClientRect()

      const below = () => (lastGap()?.top ?? 0) + (main?.scrollTop ?? 0)
      const reached = below()

      const caughtUp = new MutationObserver(() => {
        const gap = lastGap()

        if (gap === undefined || below() <= reached) {
          return
        }

        caughtUp.disconnect()
        main?.scrollBy(0, gap.top - window.innerHeight - 200)
        resolve()
      })

      caughtUp.observe(tree, { childList: true, subtree: true })
      main?.scrollBy(0, 700)
    })
  })
  await outline.evaluate((tree) => tree.closest("main")?.scrollBy(0, 400))
  await expect.poll(gapsInView).toBe(0)
})
