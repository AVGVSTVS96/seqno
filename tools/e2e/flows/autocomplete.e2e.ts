import { appAvailable } from "../src/env.ts"
import { expect, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

test("[[ block suggestions insert a working reference and leave typing after it", async ({
  page,
  seqno,
}) => {
  await seqno.openDemoGraph()
  const welcome = "Welcome to the seqno demo graph"
  const first = seqno.today.getByRole("treeitem").filter({ hasText: welcome })
  await first.click()
  await page.keyboard.press("End")
  await page.keyboard.type(" [[most in one go")

  const list = page.getByRole("listbox", { name: "Search for a page or block" })
  const selected = list.getByRole("option", { selected: true })
  await expect(selected).toHaveText("New page most in one go")
  await page.keyboard.press("ArrowUp")
  await expect(selected).toContainText("Picked 1.4 kg of tomatoes")
  await expect(selected.locator("mark")).toHaveText("most in one go")
  await page.keyboard.press("Enter")
  await expect(list).toHaveCount(0)
  await page.keyboard.type("!")
  await expect(seqno.editor).toHaveText(`${welcome} ((0199c3e2-41a7-7d20-8c3f-6a5b9e2f3a05))!`)
  await page.keyboard.press("Escape")
  await expect(first).toContainText("Picked 1.4 kg of tomatoes")
})
