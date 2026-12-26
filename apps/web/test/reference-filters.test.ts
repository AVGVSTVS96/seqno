import { assert, describe, it } from "@effect/vitest"
import { BlockId, PageId } from "@seqno/domain"
import type { Block } from "@seqno/domain"
import {
  filterChoices,
  filterReferences,
  readFilters,
  referencePaths,
  writeFilters,
} from "../src/ui/pages/reference-filters.ts"

const pageId = PageId.make("01920000-0000-7000-8000-100000000001")
const parent = BlockId.make("01920000-0000-7000-8000-200000000001")
const child = BlockId.make("01920000-0000-7000-8000-200000000002")
const sibling = BlockId.make("01920000-0000-7000-8000-200000000003")

const block = (id: BlockId, text: string, parentId: BlockId | null): Block => ({
  id,
  pageId,
  parentId,
  text,
  collapsed: false,
  props: {},
})

const tree = {
  page: { id: pageId, name: "reading", title: "Reading", journalDay: null, props: {} },
  blocks: [
    block(parent, "Things to read about [[Gardens]]", null),
    block(child, "Guide to [[Seeds]] #winter #winter", parent),
    block(sibling, "See [[Seeds]] #summer", null),
  ],
}

const references = [
  { pageId, blockId: child },
  { pageId, blockId: sibling },
]

const paths = new Map(referencePaths(tree, [child, sibling]))

describe("linked reference filters", () => {
  it("matches all included names in a block, its parents and its page, and no excluded ones", () => {
    assert.deepStrictEqual(
      filterReferences(
        references,
        paths,
        readFilters('{"Gardens" true, "reading" true, "winter" true}'),
      ),
      [{ pageId, blockId: child }],
    )
    assert.deepStrictEqual(
      filterReferences(references, paths, readFilters('{"gardens" true, "summer" true}')),
      [],
    )
    assert.deepStrictEqual(
      filterReferences(references, paths, readFilters('{"reading" true, "gardens" false}')),
      [{ pageId, blockId: sibling }],
    )
  })

  it("counts each page once per hit and hides the page being viewed", () => {
    const titles = new Map([
      ["gardens", "Gardens"],
      ["reading", "Reading"],
      ["seeds", "Seeds"],
      ["winter", "Winter"],
      ["summer", "Summer"],
    ])

    assert.deepStrictEqual(filterChoices(references, paths, titles, new Set(["seeds"])), [
      { name: "reading", title: "Reading", count: 2 },
      { name: "gardens", title: "Gardens", count: 1 },
      { name: "summer", title: "Summer", count: 1 },
      { name: "winter", title: "Winter", count: 1 },
    ])
  })

  it("stores one line of Logseq EDN and removes the property when cleared", () => {
    const filters = readFilters('{"GARDENS" true, "Winter" false}')
    assert.strictEqual(writeFilters(filters), '{"gardens" true, "winter" false}')
    assert.strictEqual(writeFilters(new Map()), null)
    assert.strictEqual(readFilters("malformed {").size, 0)
    assert.strictEqual(readFilters('{"winter" "true"}').size, 0)
  })
})
