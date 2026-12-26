import { RegistryProvider } from "@effect/atom-react"
import { expect, test } from "vitest"
import { page, userEvent } from "vitest/browser"
import { render } from "vitest-browser-react"
import { coreLayer, Outliner } from "../src/index.ts"
import { block, fakeCore, pageId } from "./fake-core.ts"
import { themeTokens } from "./theme.ts"

test("a query table follows edits even when the same blocks still match", async () => {
  const task = block(1, "TODO wash")
  const core = fakeCore([task, block(2, "{{query (task TODO)}}")], [task])

  await render(
    <RegistryProvider initialValues={[[coreLayer, core.layer]]}>
      <style>{themeTokens}</style>
      <Outliner pageId={pageId} zoom={null} onNavigate={() => {}} />
    </RegistryProvider>,
  )

  await page.getByRole("button", { name: "Show as a table" }).click()
  const table = page.getByRole("table")
  await expect.poll(() => table.element().textContent).toContain("wash")
  await page
    .getByRole("treeitem")
    .first()
    .click({ position: { x: 200, y: 14 } })
  await userEvent.keyboard("{End} dishes{Escape}")
  await expect.poll(() => table.element().textContent).toContain("wash dishes")
})
