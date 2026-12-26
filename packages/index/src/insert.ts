import { Schema } from "effect"
import { indexedText } from "@seqno/domain"
import type { BlockId, GraphEvent, PageId } from "@seqno/domain"
import type { PropertyConfig } from "@seqno/syntax"
import { blockFacets, toNum } from "./facets.ts"
import type { Row, Statements } from "./sqlite.ts"

const blocksSql = `INSERT INTO blocks (rid, id, page, parent, content, created, updated)
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6
  FROM json_each(?)`

const tasksSql = `INSERT INTO tasks (block, status, priority, scheduled, deadline)
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4 FROM json_each(?)`

const refsSql = `INSERT INTO refs (block, target, tag)
  SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?)`

const propsSql = `INSERT INTO props (block, key, value, num)
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?)`

const addBacklinks = `UPDATE pages SET backlinks = backlinks + incoming.hits FROM (
  SELECT n.page AS target, count(DISTINCT r.block) AS hits
  FROM refs r JOIN page_names n ON n.name = r.target
  WHERE r.block BETWEEN ? AND ? AND n.page != ?
  GROUP BY n.page
) AS incoming WHERE rid = incoming.target`

const write = (db: Statements, sql: string, rows: readonly Row[]) => {
  if (rows.length > 0) {
    db.run(sql, [JSON.stringify(rows)])
  }
}

const decodePage = Schema.decodeUnknownSync(Schema.Tuple([Schema.Int, Schema.Int, Schema.Int]))
const batchSize = 256

export const insertNewBlocks = (
  db: Statements,
  pageId: PageId,
  events: readonly GraphEvent[],
  properties: PropertyConfig,
): boolean => {
  if (events.length === 0 || !events.every((event) => event._tag === "BlockUpserted")) {
    return false
  }

  const page = db.all(
    `
    SELECT rid, org, (SELECT coalesce(max(rid), 0) FROM blocks)
    FROM pages WHERE id = ? AND NOT EXISTS (SELECT 1 FROM blocks WHERE page = pages.rid)`,
    [pageId],
  )[0]

  if (page === undefined) {
    return false
  }

  const [rid, org, max] = decodePage(page)
  const rows = new Map<BlockId, number>()

  for (const { block } of events) {
    if (
      block.pageId !== pageId ||
      rows.has(block.id) ||
      (block.parentId !== null && !rows.has(block.parentId))
    ) {
      return false
    }

    rows.set(block.id, max + rows.size + 1)
  }

  if (
    db.all("SELECT 1 FROM blocks WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1", [
      JSON.stringify([...rows.keys()]),
    ]).length > 0
  ) {
    return false
  }

  let linked = false

  for (let start = 0; start < events.length; start += batchSize) {
    const blocks: Row[] = []
    const tasks: Row[] = []
    const refs: Row[] = []
    const props: Row[] = []

    for (const { block, createdAt, updatedAt } of events.slice(start, start + batchSize)) {
      const id = max + start + blocks.length + 1
      const parent = block.parentId === null ? null : (rows.get(block.parentId) ?? null)
      const text = indexedText(block)

      const facets = blockFacets(text, block.props, properties, org === 1 ? "org" : "markdown")

      blocks.push([id, block.id, rid, parent, text, createdAt, updatedAt])

      if (facets.task !== null) {
        const { status, priority, scheduled, deadline } = facets.task
        tasks.push([id, status, priority, scheduled, deadline])
      }

      for (const target of facets.refs) {
        refs.push([id, target, facets.tags.includes(target) ? 1 : 0])
      }

      for (const [key, value] of facets.props) {
        props.push([id, key, value, toNum(value)])
      }
    }

    write(db, blocksSql, blocks)
    write(db, tasksSql, tasks)
    write(db, refsSql, refs)
    write(db, propsSql, props)
    linked ||= refs.length > 0
  }

  const range = [max + 1, max + events.length]
  db.run(
    "INSERT INTO fts (rowid, content) SELECT rid, content FROM blocks WHERE rid BETWEEN ? AND ?",
    range,
  )

  if (linked) {
    db.run(addBacklinks, [...range, rid])
  }

  return true
}
