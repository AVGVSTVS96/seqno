# @seqno/index

The core side's SQLite index, built from `GraphEvent`s and rebuildable at any time: backlinks, unlinked references, full-text search, page stats, and live queries that re-run only when data they read changes.

## What's inside

| Export                     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Index`                    | Effect service: `apply(events)`, `rebuild(stream)`, `start(pages)` (empties the index, names every page and marks it unwritten), `owe(ids, pages)` (names pages and marks ids unwritten), `unwritten`, `refresh(contents)` (rewrites whole pages, one write each, clearing their marks and refreshing live queries once at the end), `image(stamp)`, `load(image)`, `stamp`, `query`, `watch(liveQuery)`, `search`, `backlinks`, `unlinkedReferences`, `pageStats`, `referencedPages`, `blockRefCounts`, and a `watch*` stream for each. |
| `Sqlite`, `layerDriver`    | The driver port. A driver implements only `exec`, `run`, `all`, `serialize` and `deserialize`; transactions and errors are shared.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `@seqno/index/node`        | `layerNode(path?)` on `node:sqlite`, for tests and tools.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@seqno/index/wasm`        | `layerWasm({ directory, file })` on sqlite-wasm with an OPFS file, and `layerWasmMemory` in memory.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `SCHEMA`, `SCHEMA_VERSION` | `@seqno/query`'s tables plus a `meta` table for the stamp. A file with another version is dropped and recreated.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `isReadKey`, `ReadKey`     | Turn `@seqno/query`'s read set into typed index keys.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `PropertySettings`         | The graph's `config.edn` property settings (`@seqno/syntax` `PropertyConfig`), with Logseq's defaults when not provided. Keys it lists as comma-separated index each value as a page reference.                                                                                                                                                                                                                                                                                                                                          |

- `image(stamp)` stores the stamp in the `meta` table and returns the whole database (`sqlite3_serialize`); `load(image)` swaps it in and returns its stamp. An image SQLite can't read is tried in a scratch connection first, so it leaves an empty index instead of a broken one; one from another schema version or without a stamp is dropped too.
- `start` and `owe` write every page `pages` reads, in one write that reads them under the index's write lock, so a half-filled index already knows every page's name and alias and never lists a page that exists as one that is only referenced.
- The `unwritten` marks live in the index, so an image saved part-way through a fill says which pages it still owes, and loading it lets the fill go on.
- `refresh(contents)` takes each page's events as read from the graph now: blocks the index still has on that page but the events don't are deleted, and a page with no events is deleted. It is how a loaded image catches up.
- Each `apply` wakes only live queries whose keys changed. `watchQuery(query, ctx)` also checks the before and after values of a single edited block and skips SQL when the result cannot change. Structural changes and batches still use key matching.
- Events must come in order: a page before its blocks, a parent before its children. Otherwise the batch rolls back with `IndexError`.

## Tests

Every scenario runs on both `node:sqlite` and sqlite-wasm.

```sh
pnpm test --project @seqno/index
```

## Known gaps

- `layerWasm` (the OPFS file) has no tests here, and the web app uses `layerWasmMemory` and saves images instead (see `apps/web`).
- Two pages with the same normalized name break `pages.name_lc UNIQUE` and fail the whole batch.
