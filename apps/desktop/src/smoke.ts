import { _electron as electron, expect } from "@playwright/test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const profile = await mkdtemp(join(tmpdir(), "seqno-desktop-"))

try {
  const app = await electron.launch({
    args: [".", `--user-data-dir=${profile}`],
  })

  try {
    const page = await app.firstWindow()
    const first = page.getByRole("treeitem").first()

    await expect(page.getByRole("button", { name: "Open a folder" })).toBeVisible()

    await page.getByRole("button", { name: "Getting started", exact: true }).click()
    await first.click()
    await page.keyboard.press("End")
    await page.keyboard.type(", from desktop")
    await page.keyboard.press("Escape")

    await expect(page.locator("[data-save-state]")).toHaveAttribute("data-save-state", "saved")

    await page.reload()
    await expect(first).toHaveText("Welcome to the seqno demo graph, from desktop")

    await page.goto("seqno://app/graphs")
    await expect(page.getByRole("heading", { name: "All graphs" })).toBeVisible()
  } finally {
    await app.close()
  }
} finally {
  await rm(profile, { recursive: true, force: true })
}
