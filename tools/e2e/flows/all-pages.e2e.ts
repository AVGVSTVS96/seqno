import { appAvailable } from "../src/env.ts"
import { fixtureGraph, seedOpfs } from "../src/opfs.ts"
import { expect, openDemo, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

test("All pages combines filters and keeps a compact, sortable list across reloads", async ({
  page,
}) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, "/all-pages")
  const table = page.getByRole("table", { name: "All pages" })
  const list = page.getByRole("list", { name: "All pages" })
  const source = page.getByRole("combobox", { name: "Page source" })
  const tag = page.getByRole("combobox", { name: "Page tag" })
  const names = list.getByRole("link")

  await page.getByRole("button", { name: "Filter pages" }).click()
  await tag.selectOption({ label: "#recipe" })
  await expect(table.getByRole("row").nth(1)).toContainText("Sourdough")
  await expect(table.getByRole("row")).toHaveCount(2)
  await source.selectOption({ label: "Referenced only" })
  await expect(page.getByText("No matching pages")).toBeVisible()
  await page.getByRole("button", { name: "Show all pages" }).click()
  await expect(tag).toHaveValue("")
  await expect(source).toHaveValue("all")
  await page.getByRole("button", { name: "List view" }).click()
  await page.getByRole("button", { name: "Include journals" }).click()
  await page.getByRole("button", { name: "Sort pages" }).click()
  await page.getByRole("menuitemradio", { name: "Page name" }).click()
  await source.selectOption({ label: "Referenced only" })
  await expect(names).toHaveText(["design", "greenhouse", "visual check"])
  await page
    .getByRole("combobox", { name: "Backlinks" })
    .selectOption({ label: "Without backlinks" })
  await expect(page.getByText("No matching pages")).toBeVisible()
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(names).toHaveCount(9)
  await page.reload()
  await expect(names).toHaveCount(9)
  await expect(names.first()).toHaveText("design")
  await page.getByRole("button", { name: "Table view" }).click()
  await expect(table.getByRole("columnheader", { name: "Page name" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  )
})
