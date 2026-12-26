import { RegistryProvider } from "@effect/atom-react"
import { expect, test, vi } from "vitest"
import { page, userEvent } from "vitest/browser"
import { render } from "vitest-browser-react"
import { coreLayer, Outliner } from "../src/index.ts"
import type { BlockMenuRequest } from "../src/index.ts"
import { block, fakeCore, id, pageId } from "./fake-core.ts"
import { themeTokens } from "./theme.ts"

const toolbar = () => page.getByRole("toolbar", { name: "Selected blocks" })
const button = (name: string) => toolbar().getByRole("button", { name, exact: true })

const mount = async (readOnly = false) => {
  const core = fakeCore([
    block(1, "First"),
    block(2, "Parent"),
    block(3, "Child", 2),
    { ...block(4, "TODO Last"), collapsed: true },
    block(5, "Hidden", 4),
  ])

  const menus: BlockMenuRequest[] = []

  await render(
    <RegistryProvider initialValues={[[coreLayer, core.layer]]}>
      <style>{themeTokens}</style>
      <Outliner
        pageId={pageId}
        zoom={null}
        readOnly={readOnly}
        onNavigate={() => {}}
        onBlockMenu={(request) => {
          menus.push(request)
        }}
      />
    </RegistryProvider>,
  )

  await page.getByText("Parent").click()
  await userEvent.keyboard("{Escape}")
  await expect.element(toolbar()).not.toBeInTheDocument()
  await page.getByText("Last", { exact: true }).click({ modifiers: ["Shift"] })

  return { core, menus }
}

test("the selection toolbar targets each selected subtree once and keeps the tree focused", async () => {
  const { core, menus } = await mount()
  await expect.element(toolbar()).toHaveTextContent("3 selected")
  await button("More block actions").click()
  expect(menus).toMatchObject([{ pageId, blockIds: [id(2), id(4)] }])
  await button("Cycle task marker").click()
  await expect.element(page.getByRole("tree")).toHaveFocus()
  await button("Indent").click()
  await button("Outdent").click()
  await button("Delete selected blocks").click()
  await expect.element(toolbar()).not.toBeInTheDocument()
  expect(core.commands).toEqual([
    { _tag: "EditText", blockId: id(2), from: 0, to: 0, insert: "TODO " },
    { _tag: "EditText", blockId: id(4), from: 0, to: 4, insert: "DOING" },
    { _tag: "Indent", blockIds: [id(2), id(4)] },
    { _tag: "Outdent", blockIds: [id(2), id(4)] },
    { _tag: "DeleteBlocks", blockIds: [id(2), id(4)] },
  ])
})

test("copy includes collapsed children and the selection can be dismissed without editing", async () => {
  const { core } = await mount()
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()

  try {
    await button("Copy blocks").click()
    expect(write).toHaveBeenCalledWith("- Parent\n\t- Child\n- TODO Last\n\t- Hidden")
  } finally {
    write.mockRestore()
  }

  await button("Clear selection").click()
  await expect.element(toolbar()).not.toBeInTheDocument()
  expect(page.getByRole("treeitem", { selected: true }).elements()).toHaveLength(0)
  expect(core.commands).toEqual([])
})

test("Alt+F10 reaches the toolbar, arrows move between actions, Escape returns to the selection", async () => {
  await mount()
  await userEvent.keyboard("{Alt>}{F10}{/Alt}")
  await expect.element(button("Copy blocks")).toHaveFocus()
  await userEvent.keyboard("{ArrowRight}")
  await expect.element(button("Outdent")).toHaveFocus()
  await userEvent.keyboard("{Escape}")
  await expect.element(page.getByRole("tree")).toHaveFocus()
  await expect.element(toolbar()).toBeVisible()
  await userEvent.keyboard("{Escape}")
  await expect.element(toolbar()).not.toBeInTheDocument()
})

test("read-only outlines have no selection toolbar", async () => {
  await mount(true)
  await expect.element(toolbar()).not.toBeInTheDocument()
})
