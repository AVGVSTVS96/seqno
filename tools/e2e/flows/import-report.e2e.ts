import { appAvailable } from "../src/env.ts"
import { fixtureGraph, removeOpfsEntry, seedOpfs, writeOpfsFile } from "../src/opfs.ts"
import { expect, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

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
