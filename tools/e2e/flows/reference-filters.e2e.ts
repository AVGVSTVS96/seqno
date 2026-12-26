import { appAvailable } from "../src/env.ts"
import { fixtureGraph, seedOpfs } from "../src/opfs.ts"
import { expect, openDemo, saved, test } from "../src/test.ts"

test.skip(!appAvailable, "waits on apps/web")

test("linked references can include and exclude pages, remember filters and clear them", async ({
  page,
}) => {
  await seedOpfs(page, fixtureGraph("graphs/showcase"), ["graphs", "demo"])
  await openDemo(page, "/page/garden%20plan")
  const linked = page.getByRole("region", { name: /^Linked references/u })
  const groups = linked.getByRole("region")
  const button = linked.getByRole("button", { name: "Filter linked references" })
  const dialog = page.getByRole("dialog", { name: "Filter linked references" })
  const seeds = dialog.getByRole("button", { name: /^Seed Inventory/u })

  await expect(groups).toHaveCount(3)
  await button.click()
  await dialog.getByRole("searchbox").fill("SEED")
  await expect(dialog.getByRole("button", { name: /^Showcase/u })).toHaveCount(0)
  await seeds.click()
  await expect(dialog.getByRole("button", { name: "Remove Seed Inventory" })).toBeVisible()
  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(groups).toHaveCount(1)
  await expect(groups).toHaveAccessibleName("Seed Inventory")
  await saved(page)
  await page.reload()
  await expect(groups).toHaveCount(1)
  await expect(groups).toHaveAccessibleName("Seed Inventory")

  await button.click()
  await dialog.getByRole("button", { name: "Remove Seed Inventory" }).click()
  await seeds.click({ modifiers: ["Shift"] })
  await expect(dialog.getByText("Excludes", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(groups).toHaveCount(2)
  await expect(linked.getByRole("region", { name: "Seed Inventory" })).toHaveCount(0)

  await button.click()
  await dialog.getByRole("button", { name: "Clear filters" }).click()
  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(groups).toHaveCount(3)
})
