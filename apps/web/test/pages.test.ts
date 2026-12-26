import { assert, describe, it } from "@effect/vitest"
import { BlockId, PageId } from "@seqno/domain"
import type { Block, Page } from "@seqno/domain"
import {
  crumbLabel,
  groupByPage,
  listValues,
  outermost,
  pageRows,
  pageTags,
  timestamp,
  trailOf,
  visibleProps,
  visibleRows,
} from "../src/ui/pages/model.ts"
import { groupsOf, highlight } from "../src/ui/search/model.ts"
import type { Item } from "../src/ui/search/model.ts"

const pageId = (n: number) => PageId.make(`01920000-0000-7000-8000-1${String(n).padStart(11, "0")}`)

const blockId = (n: number) =>
  BlockId.make(`01920000-0000-7000-8000-2${String(n).padStart(11, "0")}`)

const pageOf = (n: number, title: string, journalDay: number | null = null): Page => ({
  id: pageId(n),
  name: title.toLowerCase(),
  title,
  journalDay,
  props: {},
})

const blockOf = (n: number, page: number, text: string, parent: number | null = null): Block => ({
  id: blockId(n),
  pageId: pageId(page),
  parentId: parent === null ? null : blockId(parent),
  text,
  collapsed: false,
  props: {},
})

const label = (item: Item) => {
  switch (item._tag) {
    case "Create": {
      return `create ${item.title}`
    }

    case "Page": {
      return `page ${item.page.title}`
    }

    case "Block": {
      return `block ${item.crumbs.join(" / ")}: ${item.block.text}`
    }

    case "Command": {
      return `command ${item.command.label}`
    }

    case "Filter": {
      return `filter ${item.text}`
    }

    case "Theme": {
      return `theme ${item.theme.name}`
    }

    case "File": {
      return `file ${item.file.path}`
    }
  }
}

const command = (id: string, title: string) => ({ id, label: title, keys: [] })

const garden = pageOf(1, "Garden Plan")
const reading = pageOf(2, "Reading List")
const today = pageOf(3, "Oct 6th, 2026", 20_261_006)

describe("linked references", () => {
  it("groups references by page in the order the core sent them", () => {
    assert.deepStrictEqual(
      groupByPage([
        { blockId: blockId(1), pageId: today.id },
        { blockId: blockId(2), pageId: garden.id },
        { blockId: blockId(3), pageId: today.id },
      ]),
      [
        { pageId: today.id, blockIds: [blockId(1), blockId(3)] },
        { pageId: garden.id, blockIds: [blockId(2)] },
      ],
    )
  })

  it("walks a block's parents for its breadcrumb and drops blocks inside other hits", () => {
    const blocks = [
      blockOf(1, 2, "Books to finish"),
      blockOf(2, 2, "*Soil Science*, borrowed", 1),
      blockOf(3, 2, "due back on [[Oct 20th, 2026]]", 2),
    ]

    const trail = trailOf(blocks)
    assert.deepStrictEqual(
      trail(blockId(3)).map((block) => crumbLabel(block.text)),
      ["Books to finish", "*Soil Science*, borrowed"],
    )
    assert.deepStrictEqual(outermost([blockId(3), blockId(1)], trail), [blockId(1)])
  })

  it("strips markup from breadcrumb labels and keeps the first line", () => {
    assert.strictEqual(
      crumbLabel("## Move into [[projects/Greenhouse]]\nsecond"),
      "Move into projects/Greenhouse",
    )
    assert.strictEqual(
      crumbLabel("**Bold** and ==marked== #[[visual check]]"),
      "Bold and marked #visual check",
    )
  })
})

describe("all pages", () => {
  const rows = pageRows(
    [reading, garden, today],
    [
      { pageId: garden.id, backlinks: 3, created: 1000, updated: 9000 },
      { pageId: today.id, backlinks: 0, created: 2000, updated: 5000 },
    ],
  )

  it("sorts by a column, filters by title and hides journals on request", () => {
    const titles = (
      sort: "title" | "backlinks" | "updated",
      descending: boolean,
      journals = true,
    ) =>
      visibleRows(rows, { sort: { column: sort, descending }, filter: "", journals }).map(
        (row) => row.page.title,
      )

    assert.deepStrictEqual(titles("title", false), ["Garden Plan", "Oct 6th, 2026", "Reading List"])
    assert.deepStrictEqual(titles("updated", true), [
      "Garden Plan",
      "Oct 6th, 2026",
      "Reading List",
    ])
    assert.deepStrictEqual(titles("backlinks", true, false), ["Garden Plan", "Reading List"])
    assert.deepStrictEqual(
      visibleRows(rows, {
        sort: { column: "title", descending: false },
        filter: " PLAN ",
        journals: true,
      }).map((row) => row.page.title),
      ["Garden Plan"],
    )
  })

  it("filters on exact page tags and backlink counts alongside search and journals", () => {
    const pages = [
      { ...garden, props: { tags: "Seeds, #[[Bed Plans]]" } },
      { ...reading, props: { tags: "[[bed plans]], Seeds 2" } },
      { ...today, props: { tags: "#Seeds" } },
    ]

    const tagged = pageRows(pages, [
      { pageId: garden.id, backlinks: 3, created: 1000, updated: 9000 },
      { pageId: reading.id, backlinks: 0, created: 1000, updated: 9000 },
    ])

    const options = {
      sort: { column: "title", descending: false },
      filter: "",
      journals: false,
    } as const

    assert.deepStrictEqual(pageTags(pages), [
      ["bed plans", "Bed Plans"],
      ["seeds", "Seeds"],
      ["seeds 2", "Seeds 2"],
    ])
    assert.deepStrictEqual(
      visibleRows(tagged, { ...options, tag: "Seeds" }).map((row) => row.page.title),
      ["Garden Plan"],
    )
    assert.deepStrictEqual(
      visibleRows(tagged, { ...options, tag: "bed plans", backlinks: "without" }).map(
        (row) => row.page.title,
      ),
      ["Reading List"],
    )
    assert.deepStrictEqual(
      visibleRows(tagged, { ...options, tag: "BED PLANS", backlinks: "with", filter: "read" }),
      [],
    )
  })

  it("prints times as Logseq does and leaves pages without blocks blank", () => {
    assert.strictEqual(timestamp(new Date(2026, 9, 6, 9, 5).getTime()), "2026-10-06 09:05")
    assert.strictEqual(timestamp(null), "")
  })
})

describe("page properties", () => {
  it("hides Logseq's bookkeeping properties and splits list values", () => {
    assert.deepStrictEqual(
      visibleProps({
        alias: "Allotment",
        favorite: "true",
        "logseq.order-list-type": "number",
        plot: "14B",
      }),
      [
        ["alias", "Allotment"],
        ["plot", "14B"],
      ],
    )
    assert.deepStrictEqual(listValues("[[design]], #fixtures, , visual check"), [
      "design",
      "fixtures",
      "visual check",
    ])
  })
})

describe("search palette", () => {
  it("marks every query word wherever it appears, ignoring case", () => {
    assert.deepStrictEqual(
      highlight("Seed orders go on the [[Seed Inventory]] page.", "seed inv"),
      [
        { text: "Seed", mark: true },
        { text: " orders go on the [[", mark: false },
        { text: "Seed", mark: true },
        { text: " ", mark: false },
        { text: "Inv", mark: true },
        { text: "entory]] page.", mark: false },
      ],
    )
  })

  it("lists nodes with Create after the first match, then recent pages", () => {
    const groups = groupsOf({
      query: "gar",
      hits: {
        pages: [garden],
        blocks: [blockOf(7, 2, "for the Garden Plan", 6)],
        ancestors: [blockOf(6, 2, "**Books** to finish")],
      },
      pages: [garden, reading, today],
      referenced: [],
      stats: [
        { pageId: garden.id, backlinks: 3, created: 1, updated: 2 },
        { pageId: reading.id, backlinks: 1, created: 1, updated: 3 },
      ],
      expanded: new Set(),
    })

    assert.deepStrictEqual(
      groups.map((group) => [group.title, group.items.map(label)]),
      [
        [
          "Nodes",
          [
            "page Garden Plan",
            "create gar",
            "block Reading List / Books to finish: for the Garden Plan",
          ],
        ],
        ["Recently updated", ["page Garden Plan"]],
      ],
    )
  })

  it("skips Create when the query names a page or an alias, and caps recent pages at five", () => {
    const pages = [
      { ...garden, props: { alias: "Allotment" } },
      ...[4, 5, 6, 7, 8, 9].map((n) => pageOf(n, `Page ${n}`)),
    ]

    const groups = groupsOf({
      query: "allotment",
      hits: { pages: [], blocks: [], ancestors: [] },
      pages,
      referenced: [],
      stats: pages.map((page, at) => ({ pageId: page.id, backlinks: 0, created: 0, updated: at })),
      expanded: new Set(),
    })

    assert.deepStrictEqual(groups, [])

    const recent = groupsOf({
      query: "",
      hits: { pages: [], blocks: [], ancestors: [] },
      pages,
      referenced: [],
      stats: pages.map((page, at) => ({ pageId: page.id, backlinks: 0, created: 0, updated: at })),
      expanded: new Set(),
    })

    assert.deepStrictEqual(
      recent.map((group) => [group.title, group.total, group.items.length]),
      [["Recently updated", 7, 5]],
    )
  })

  const commands = [
    command("ui/toggle-wide-mode", "Toggle wide mode"),
    command("ui/toggle-theme", "Toggle between dark/light theme"),
    command("ui/toggle-settings", "Toggle settings"),
    command("ui/toggle-right-sidebar", "Toggle right sidebar"),
    command("ui/toggle-left-sidebar", "Toggle left sidebar"),
    command("ui/toggle-help", "Toggle help"),
    command("go/home", "Go to home"),
  ]

  const noHits = { pages: [], blocks: [], ancestors: [] }

  const palette = (query: string, filter: "current-page" | "nodes" | "commands" | null = null) =>
    groupsOf({
      query,
      hits: noHits,
      pages: [garden],
      referenced: [],
      stats: [],
      expanded: new Set(),
      filter,
      filters: ["current-page", "nodes", "commands", "themes"],
      commands,
      themes: [],
      pageHits: { pages: [], blocks: [blockOf(9, 1, "toggle the sprinklers")], ancestors: [] },
    }).map((group) => [group.title, group.total, group.items.map(label)])

  it("lists matching commands, five at a time, then Create and the filters", () => {
    assert.deepStrictEqual(palette("toggle"), [
      [
        "Commands",
        6,
        [
          "command Toggle wide mode",
          "command Toggle between dark/light theme",
          "command Toggle settings",
          "command Toggle right sidebar",
          "command Toggle left sidebar",
        ],
      ],
      [null, 1, ["create toggle"]],
      [
        "Filters",
        4,
        [
          "filter Search only current page",
          "filter Search only nodes",
          "filter Search only commands",
          "filter Search only themes",
        ],
      ],
    ])
  })

  it("turns a slash into the filter list, matched by what follows it", () => {
    assert.deepStrictEqual(palette("/com"), [["Filters", 1, ["filter Search only commands"]]])
    assert.deepStrictEqual(palette("garden/no"), [
      [null, 1, ["create garden/no"]],
      ["Filters", 1, ["filter Search only nodes"]],
    ])
  })

  it("shows only the filtered group, in full", () => {
    assert.deepStrictEqual(palette("", "commands")[0]?.[1], 7)
    assert.deepStrictEqual(palette("home", "commands"), [["Commands", 1, ["command Go to home"]]])
    assert.deepStrictEqual(palette("toggle", "current-page"), [
      ["Current page", 1, ["block Garden Plan: toggle the sprinklers"]],
    ])
  })

  it("lists a page that exists only as a tag, and offers no Create for it", () => {
    const groups = groupsOf({
      query: "greenhouse",
      hits: { pages: [], blocks: [], ancestors: [] },
      pages: [garden],
      referenced: [
        { name: "greenhouse", title: "greenhouse" },
        { name: "old greenhouse", title: "Old greenhouse" },
        { name: "seeds", title: "seeds" },
      ],
      stats: [],
      expanded: new Set(),
    })

    assert.deepStrictEqual(
      groups.map((group) => [
        group.title,
        group.items.map((item) => (item._tag === "Page" ? item.page.title : item._tag)),
      ]),
      [["Nodes", ["greenhouse", "Old greenhouse"]]],
    )
  })
})
