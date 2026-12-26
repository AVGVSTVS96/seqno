import { expect, test } from "../src/test.ts"
import { board, newBoard } from "../src/whiteboard.ts"

test("board buttons show Logseq's styled tooltip after 300ms, beside the tool bar and above the action bar", async ({
  page,
}) => {
  const start = Date.now()
  await page.clock.install({ time: start })
  await newBoard(page)
  await page.clock.pauseAt(start + 60_000)
  const tooltip = page.getByRole("tooltip")

  const undo = board(page).getByRole("button", { name: "Undo", exact: true })
  await expect(undo).not.toHaveAttribute("title")
  await undo.hover()
  await page.clock.runFor(299)
  await expect(tooltip).toBeHidden()
  await page.clock.runFor(1)
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText("Undo")
  await expect(tooltip.locator(".wb-tooltip-keys")).toHaveText("Mod+Z")
  await expect(tooltip).toHaveCSS("font-size", "15px")
  await expect(tooltip).toHaveCSS("padding", "10px 15px")
  const [above, undoBox] = await Promise.all([tooltip.boundingBox(), undo.boundingBox()])
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeCloseTo((undoBox?.y ?? 0) - 10, 0)

  const select = board(page).getByRole("button", { name: "Select", exact: true })
  await select.hover()
  await page.clock.runFor(300)
  await expect(tooltip).toContainText("Select")
  const [beside, selectBox] = await Promise.all([tooltip.boundingBox(), select.boundingBox()])
  expect((beside?.x ?? 0) + (beside?.width ?? 0)).toBeCloseTo((selectBox?.x ?? 0) - 10, 0)

  await page.mouse.down()
  await expect(tooltip).toBeHidden()
  await page.mouse.up()
  await page.clock.runFor(500)
  await expect(tooltip).toBeHidden()

  await undo.hover()
  await page.clock.runFor(300)
  await expect(tooltip).toContainText("Undo")
  await page.mouse.move(400, 400)
  await expect(tooltip).toBeHidden()
})
