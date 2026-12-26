import { _electron as electron, expect } from "@playwright/test"
import type { ElectronApplication, Page } from "@playwright/test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"

const packaged = process.argv.includes("--packaged")
const scratch = await realpath(await mkdtemp(join(import.meta.dirname, "seqno-desktop-")))
const profile = join(scratch, "profile")
const release = (directory: string) => resolve("release", directory)

const executable = () => {
  if (process.platform === "win32") {
    return release("win-unpacked/seqno.exe")
  }

  if (process.platform === "darwin") {
    const directory = process.arch === "arm64" ? "mac-arm64" : "mac"

    return release(`${directory}/seqno.app/Contents/MacOS/seqno`)
  }

  return release("linux-unpacked/seqno")
}

const demo = async (page: Page) => {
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
}

const drop = async (page: Page, folder: string) => {
  const session = await page.context().newCDPSession(page)

  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await session.send("Input.dispatchDragEvent", {
      type,
      x: 310,
      y: 240,
      data: { items: [], files: [folder], dragOperationsMask: 1 },
    })
  }

  await session.detach()
}

const nativeFiles = async (app: ElectronApplication, page: Page) => {
  const graph = join(scratch, "Daily notes")
  const file = join(graph, "notes", "Work.md")
  await mkdir(join(graph, "notes"), { recursive: true })
  await mkdir(join(graph, "logseq"))
  await writeFile(join(graph, "logseq", "config.edn"), '{:pages-directory "notes"}')
  await writeFile(file, "- A local page\n")
  await writeFile(join(scratch, "outside.md"), "Outside the graph")

  const actions = await app.evaluateHandle(({ shell }) => {
    const paths: string[] = []
    shell.showItemInFolder = (path) => {
      paths.push(`reveal ${path}`)
    }

    shell.openPath = async (path) => {
      paths.push(`open ${path}`)

      return await Promise.resolve("")
    }

    return paths
  })

  await drop(page, graph)
  await expect(page.locator(".graph-switcher-trigger")).toContainText("Daily notes")
  await expect(page.getByRole("article").first()).toBeVisible()
  await page.goto("seqno://app/page/work")

  const first = page.getByRole("treeitem").first()
  await expect(first).toHaveText("A local page")
  await first.click()
  await page.keyboard.press("End")
  await page.keyboard.type(" edited")
  await page.keyboard.press("Escape")
  await expect.poll(async () => await readFile(file, "utf-8")).toContain("A local page edited")

  await page.reload()
  await expect(first).toHaveText("A local page edited")

  for (const name of ["Show in folder", "Open in default app"]) {
    await page.getByRole("button", { name: "More", exact: true }).click()
    await page.getByRole("menuitem", { name, exact: true }).click()
  }

  await expect
    .poll(async () => await actions.jsonValue())
    .toEqual([`reveal ${file}`, `open ${file}`])
  expect(
    await page.evaluate(`window.seqnoDesktop.pageFile("Daily notes", "../outside.md", "open")`),
  ).toBe(false)
  expect(
    await page.evaluate(`window.seqnoDesktop.pageFile("Daily notes", "logseq/config.edn", "open")`),
  ).toBe(false)
  expect(
    await page.evaluate(`window.seqnoDesktop.pageFile("Other", "notes/Work.md", "open")`),
  ).toBe(false)
}

try {
  const profileArg = `--user-data-dir=${profile}`

  const app = await electron.launch(
    packaged
      ? { executablePath: process.argv[3] ?? executable(), args: [profileArg] }
      : { args: [".", profileArg] },
  )

  try {
    const page = await app.firstWindow()

    expect(await app.evaluate(({ app: running }) => running.isPackaged)).toBe(packaged)
    await demo(page)

    try {
      await nativeFiles(app, page)
    } catch (error) {
      const screen = await page.locator("body").textContent()
      throw new Error(`Could not use the native graph. seqno showed ${screen}`, { cause: error })
    }
  } finally {
    await app.close()
  }
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 4 })
}
