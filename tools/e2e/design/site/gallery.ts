import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import type { Locator, Page } from "@playwright/test"
import { seedOpfs } from "../../src/opfs.ts"
import { serveMarketplace, useTheme as pickTheme } from "../../src/plugins.ts"
import { drag, newBoard, rename } from "../../src/whiteboard.ts"
import { openSeqno } from "../seqno.ts"
import { materializeShowcase } from "../showcase.ts"
import { encode } from "./encode.ts"

const only = process.argv[2]
const size = { width: 1280, height: 800 }

const browser = await chromium.launch({
  executablePath: process.env["CHROME"] ?? "/usr/bin/google-chrome-stable",
  headless: true,
  args: ["--force-color-profile=srgb", "--hide-scrollbars", "--disable-dev-shm-usage"],
})

const scratch = await mkdtemp(join(tmpdir(), "seqno-gallery-"))

const dismissed = [
  "contents",
  "graph-menu:demo",
  "graph-menu:developer",
  "page-link",
  "shift-click",
  "references",
  "search",
]

const open = async (theme: string, sidebar: boolean, viewport = size) => {
  const context = await browser.newContext({
    baseURL: process.env["SEQNO_APP"] ?? "http://127.0.0.1:4300",
    viewport,
    deviceScaleFactor: 2,
  })

  await serveMarketplace(context)
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.addInitScript(
    (given) => {
      localStorage.setItem("seqno.theme", JSON.stringify(given.theme))
      localStorage.setItem("seqno.leftSidebar", JSON.stringify(given.sidebar))
      localStorage.setItem("seqno.dismissedHints", JSON.stringify(given.dismissed))
      localStorage.setItem("seqno.onboardingWhiteboard", "true")
      localStorage.setItem("seqno.whiteboardTour", "true")
    },
    { theme, sidebar, dismissed },
  )

  return page
}

const save = async (page: Page, name: string) => {
  const png = join(scratch, `${name}.png`)
  await page.addStyleTag({ content: 'button[aria-label="Help"] { visibility: hidden }' })
  await page.waitForFunction(() => [...document.images].every((image) => image.complete))
  await page.screenshot({ path: png, animations: "disabled" })
  const width = page.viewportSize()?.width ?? size.width
  encode(png, name, [width / 2, width, width * 2])
  await page.context().close()
  console.log(name)
}

const looks = [
  { name: "theme-seqno", mode: "light" },
  { name: "theme-laurel", mode: "light", plugin: "Laurel theme", theme: "Laurel theme" },
  { name: "theme-mocha", mode: "dark", plugin: "Catppuccin", theme: "Catppuccin Mocha" },
  { name: "theme-atlas", mode: "light", plugin: "Atlas Theme", theme: "Atlas Theme: Light" },
  { name: "theme-dev", mode: "dark", plugin: "Dev theme", theme: "Dev theme" },
] as const

const themed = async (look: (typeof looks)[number]) => {
  const page = await open(look.mode, true, { width: 1080, height: 675 })
  const graph = await materializeShowcase(new Date())
  await cp(join(import.meta.dirname, "theme-page.md"), join(graph, "pages", "Cold frame.md"))
  await seedOpfs(page, graph, ["graphs", "demo"])
  await rm(graph, { recursive: true })
  await openSeqno(page, "/")

  if ("plugin" in look) {
    await pickTheme(page, look.plugin, look.theme)
  }

  await page.goto("/page/cold%20frame")
  await page.getByRole("treeitem").filter({ hasText: "Hinge the old window" }).first().waitFor()
  await page.waitForTimeout(800)
  await save(page, look.name)
}

const place = async (page: Page, title: string, at: readonly [number, number]) => {
  await page.keyboard.press("1")
  await page.mouse.dblclick(...at)
  await page.getByRole("combobox", { name: "Create or search your graph" }).fill(title)
  await page.getByRole("option", { name: title, exact: true }).click()
  await page.keyboard.press("Escape")
}

const label = async (page: Page, at: readonly [number, number], text: string) => {
  await page.mouse.dblclick(...at)
  await page.getByRole("textbox", { name: "Label" }).fill(text)
  await page.keyboard.press("Escape")
}

const paint = async (page: Page, color: string) => {
  await page.keyboard.press("1")
  await page.mouse.click(1000, 740)
  await page.getByRole("button", { name: "Color", exact: true }).first().click()
  await page.getByRole("radio", { name: color, exact: true }).first().click()
}

const board = async (theme: string) => {
  const page = await open(theme, false)
  await newBoard(page)
  await rename(page, "Plot 14")
  await place(page, "Three Sisters", [470, 150])

  const beds = [
    { text: "Tomatoes", x: 110, y: 130, color: "red" },
    { text: "Salad", x: 110, y: 290, color: "green" },
    { text: "Three sisters", x: 110, y: 450, color: "blue" },
  ] as const

  for (const { text, x, y, color } of beds) {
    await paint(page, color)
    await page.keyboard.press("9")
    await drag(page, [x, y], [x + 200, y + 104])
    await label(page, [x + 100, y + 52], text)
  }

  await paint(page, "purple")
  await page.keyboard.press("o")
  await drag(page, [990, 330], [1150, 450])
  await label(page, [1070, 390], "Compost")
  await paint(page, "Default")

  for (const [from, to] of [
    [
      [210, 500],
      [600, 420],
    ],
    [
      [1070, 390],
      [700, 300],
    ],
  ] as const) {
    await page.keyboard.press("7")
    await drag(page, from, to)
    await page.keyboard.press("Escape")
  }

  await page.mouse.click(1000, 740)
  await save(page, `board-${theme}`)
}

const words = async (viewer: Locator, text: string) =>
  await viewer.evaluate((root, wanted) => {
    for (const span of root.querySelectorAll(".textLayer span")) {
      const at = span.textContent.indexOf(wanted)

      if (at !== -1 && span.firstChild instanceof Text) {
        const range = document.createRange()
        range.setStart(span.firstChild, at)
        range.setEnd(span.firstChild, at + wanted.length)
        const { left, right, top, height } = range.getBoundingClientRect()

        return { left, right, middle: top + height / 2 }
      }
    }

    throw new Error(`no "${wanted}" in the PDF`)
  }, text)

const paper = async (theme: string) => {
  const page = await open(theme, false)
  const graph = await materializeShowcase(new Date())
  const printer = await browser.newPage()
  await printer.setContent(await readFile(join(import.meta.dirname, "worms.html"), "utf-8"))
  await printer.pdf({ path: join(graph, "assets", "worms.pdf"), preferCSSPageSize: true })
  await printer.close()
  await cp(join(import.meta.dirname, "worms.md"), join(graph, "pages", "Worms.md"))
  await writeFile(join(graph, "README"), "")
  await seedOpfs(page, graph, ["graphs", "demo"])
  await rm(graph, { recursive: true })
  await openSeqno(page, "/page/worms")
  await page.getByRole("main").getByText("worms.pdf", { exact: true }).first().click()
  const viewer = page.locator(".seqno-pdf")
  await viewer.locator(".textLayer span").first().waitFor()
  await page.waitForTimeout(800)

  const marks = [
    ["uniform", "features", "yellow"],
    ["The subject", "interest.", "green"],
  ] as const

  for (const [from, to, color] of marks) {
    const first = await words(viewer, from)
    const last = await words(viewer, to)
    await drag(page, [first.left + 1, first.middle], [last.right - 1, last.middle])
    await viewer.locator(`.seqno-pdf-menu a[data-color=${color}]`).click()
  }

  await viewer.getByTitle("Annotations page").click()
  await page.getByRole("treeitem").nth(1).waitFor()
  await page.waitForTimeout(500)
  await save(page, `paper-${theme}`)
}

const phoneShowcase = async (theme: string) => {
  const page = await open(theme, false, { width: 400, height: 600 })
  const graph = await materializeShowcase(new Date())
  await seedOpfs(page, graph, ["graphs", "demo"])
  await rm(graph, { recursive: true })
  await openSeqno(page, "/page/showcase")
  await page.waitForTimeout(800)
  await save(page, `showcase-phone-${theme}`)
}

const modes = ["light", "dark"] as const

const jobs = {
  themes: looks.map((look) => async () => {
    await themed(look)
  }),
  phone: modes.map((mode) => async () => {
    await phoneShowcase(mode)
  }),
  board: modes.map((mode) => async () => {
    await board(mode)
  }),
  paper: modes.map((mode) => async () => {
    await paper(mode)
  }),
}

const chosen = Object.entries(jobs).flatMap(([name, run]) =>
  only === undefined || only === name ? run : [],
)

const results = await Promise.allSettled(
  chosen.map(async (job) => {
    await job()
  }),
)

for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason)
    process.exitCode = 1
  }
}

await browser.close()

await rm(scratch, { recursive: true })
