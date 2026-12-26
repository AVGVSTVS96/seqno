import { fixtureGraph, opfsFile, removeOpfsEntry, seedOpfs, writeOpfsFile } from "../src/opfs.ts"
import { expect, test } from "../src/test.ts"

test("the import lists the files it left out or changed until you close it", async ({
  page,
  seqno,
}) => {
  await seedOpfs(page, fixtureGraph("graphs/duplicated-block-ids"), ["graphs", "demo"])
  await seqno.openDemoGraph()
  const report = page.getByRole("alert").filter({ hasText: "The import left out or changed" })
  await expect(report).toContainText("The import left out or changed 2 files")
  await expect(report).toContainText("pages/duplicated-ids.md")
  await expect(report.getByRole("listitem").first()).toContainText("repeats the block id")
  await page.screenshot({ path: test.info().outputPath("import-report.png") })
  await report.getByRole("button", { name: "Close" }).click()
  await expect(report).toHaveCount(0)
})

test("the import lists only unresolved files after reopening", async ({ page, seqno }) => {
  const folder = ["graphs", "demo"]
  await seedOpfs(page, fixtureGraph("graphs/duplicated-block-ids"), folder)
  await writeOpfsFile(page, folder, "pages/notes.txt", "saved elsewhere")
  await seqno.openDemoGraph()
  const report = page.getByRole("alert").filter({ hasText: "The import left out or changed" })
  await expect(report).toContainText("The import left out or changed 3 files")
  await report.getByRole("button", { name: "Close" }).click()
  await expect(report).toHaveCount(0)
  await page.reload()
  await expect(report.getByRole("listitem")).toHaveText([
    "pages/notes.txt isn't a Markdown or Org page",
  ])
  await removeOpfsEntry(page, folder, "pages/notes.txt")
  await page.reload()
  await expect(page.getByRole("article").first()).toBeVisible()
  await expect(report).toHaveCount(0)
})

test("importing a copy keeps both pages and leaves the skipped file intact", async ({
  page,
  seqno,
}) => {
  const folder = ["graphs", "demo"]
  await seedOpfs(page, fixtureGraph("graphs/duplicated-block-ids"), folder)
  const path = "pages/second.md"
  const text = "title:: duplicated-ids\n- Saved from the second file"
  await writeOpfsFile(page, folder, path, text)
  await seqno.openDemoGraph()
  await page.getByRole("button", { name: "Review skipped files" }).click()
  const settings = page.getByRole("dialog", { name: "Settings" })
  await settings.getByRole("button", { name: "Import a copy" }).click()
  await expect(settings).toContainText("Created duplicated-ids (recovered)")
  await seqno.saved()
  await page.reload()
  await expect(page.getByRole("article").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Review skipped files" })).toHaveCount(0)
  expect((await opfsFile(page, folder, path))?.text).toBe(text)
  await page.getByRole("button", { name: "Search", exact: true }).click()
  await page
    .getByRole("searchbox", { name: "Search", exact: true })
    .fill("duplicated-ids (recovered)")
  await page
    .getByRole("listbox", { name: "Nodes" })
    .getByRole("option", { name: "duplicated-ids (recovered)", exact: true })
    .click()
  await expect(
    page.getByRole("treeitem").filter({ hasText: "Saved from the second file" }),
  ).toBeVisible()
})
