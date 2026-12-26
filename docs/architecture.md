# Architecture

seqno is a local-first outliner that reads Logseq graphs. Everything runs on your device. Devices sync through a shared folder, such as one in iCloud Drive, that the operating system copies between them. There is no seqno server.

Why each piece was chosen, with the numbers behind it, is in [decisions.md](decisions.md). What works today and what doesn't is in [roadmap.md](roadmap.md).

## Runtime

```
┌─ UI thread ─────────────────────────────────────────────────┐
│  React shell      routes, sidebars, Mod+K search            │
│  @seqno/outliner  virtualized block tree, selection, drag   │
│  @seqno/editor    CodeMirror, mounted on the focused block  │
│  @seqno/syntax    parses block text (same parser as core)   │
└──────────────┬───────────────────────────────▲──────────────┘
               │ commands, reads               │ results, live streams
               ▼                               │
   @seqno/rpc: Effect RPC over a SharedWorker, every message a Schema
               │                               │
┌─ core worker  apps/web/src/worker ───────────┴──────────────┐
│  Graph    @seqno/graph    Loro doc: movable tree + text     │
│  Index    @seqno/index    SQLite: refs, full text, queries  │
│  Queries  @seqno/query    {{query}} / Dataview -> SQL       │
│  Import   @seqno/interop  Logseq markdown -> pages          │
│  Vault    @seqno/vault    edit-log files, sync, compaction  │
└──────────────────────────────┬──────────────────────────────┘
                               │ atomic writes, listings
                               ▼
   graph folder (OPFS, or a folder picked with File System Access)
     updates/<deviceId>/<peer>-<n>.loro   snapshots/<hash>.loro   seen/<deviceId>.json
     edit-log/layout  edit-log/updates/…  edit-log/snapshots/…  edit-log/seen/…
                                          (instead, on the tree-per-page layout)
     journals/  pages/  logseq/config.edn  assets/          (Logseq's own files)
```

The UI never touches Loro, SQLite or files. It sends commands and subscribes to streams.

### Tabs

```
tab ──┐
tab ──┼──▶ SharedWorker "seqno-core" ──▶ graph "demo": one Loro doc, one index, one peer id per open
tab ──┘      holds    seqno/graph/demo            one writer for the graph
             holds    seqno/graph/demo/handover   a newer build steals it to take over
             watches  seqno/tab/<id>              each tab holds its own until it closes
```

Every tab of one seqno build talks to the same core worker, so a graph open in three tabs is still one Loro doc with one writer, and an edit in one tab reaches the others through the same watches as any other change. The worker holds a Web Lock on each open graph, so no second worker writes it at the same time. A new deploy is a new worker script, and so a second worker: when it opens a graph the older worker holds, it steals that graph's handover lock, the older worker saves and lets go, and its tabs reload into the new build. Each tab holds a lock of its own that the worker waits on, so the worker learns the moment a tab closes and closes a graph once no tab has it open.

### One edit, end to end

1. Typing becomes a `Command` (`EditText` with UTF-16 offsets, as CodeMirror reports them), sent with `Dispatch`. A keystroke that needs several commands, like a line turning into a `key:: value` property (`EditText` plus `SetProperty`), goes as one `DispatchAll`, so no watcher ever sees half of it.
2. The worker applies it to the Loro doc and commits. Loro's change events become `GraphEvent`s (`PageUpserted`, `BlockUpserted`, `BlockMoved`, ...), parents before children.
3. The index applies those events in one SQLite transaction and wakes only the live queries that read what changed.
4. Watches on the touched pages re-read them. Each tab sees the last editor change of its own that the page includes. The editor ignores older results and waits for that change before it splits a block, even when several changes produce the same text.
5. The saver writes new operations as one update file. Picked folders first stage the exact bytes in IndexedDB, keyed by device and directory handle. A failed write retries those bytes before exporting newer edits. On reopen the worker finishes a missing or empty file and refuses to overwrite different content. The header shows saved, unsaved or failed with a reason.
6. Every 5 s the vault lists the folder and merges other devices' files. Merged ops go through steps 2 to 4 too, so local and remote edits share one path.

## Data model

One Loro document per graph. A graph kept in the browser keeps each page's blocks in a tree of its own (below); a picked folder keeps pages and blocks in one movable tree:

```
tree "blocks"
  page   (root node)   uuid, title, journalDay?, props, propKeys
    block (child)      uuid, text (LoroText), props, propKeys, collapsed?, created, updated
      block ...
```

- **Pages are root nodes, blocks are their descendants.** Sibling order is the tree's own position index, not a field.
- **Each block's text is its own `LoroText`.** Two devices typing in one block merge character by character.
- **Moves are tree moves.** A block moved on two devices ends up in one place, and two concurrent moves that would form a cycle can't.
- **Properties** (`key:: value`) live in a `props` map, with a `propKeys` list that keeps the order they were written in. Refs, tags, block refs, tasks and dates stay in the text and are parsed by `@seqno/syntax`.
- **Two pages with one name** (two devices made today's journal before syncing, or created or renamed pages at once) merge into the one with the smaller id: the other's blocks move to its end, its properties fill keys the survivor lacks, and its root stays behind marked `mergedInto`, hidden from every read. A block another device adds to it later moves over the same way. The repair runs right after each commit or merge, before events go out, so the index never sees both.
- **Deleting** a block or a page moves it under a hidden root marked `trash`, which reads and events treat as gone. Loro can't move a deleted node back, so a real delete would leave undo nothing to bring back but a copy, without what another device typed into the block meanwhile.
- **Ids** are UUIDv7 (`BlockId`, `PageId`). A page's `name` is its title, NFC-normalized, trimmed and lowercased. Older Logseq `id::` values that aren't UUIDv7 are kept in `props.id`, and a `((ref))` reaches a block by either id: the worker looks a non-v7 one up in the index's `props` table (`GetBlockByRef`), and refs seqno writes to such a block use its Logseq id, so Logseq's files keep pointing at it.
- **Commands** (`@seqno/domain`): `CreatePage`, `RenamePage`, `DeletePage`, `InsertBlock(s)`, `EditText`, `SplitBlock`, `MergeWithPrevious`, `Indent`, `Outdent`, `MoveBlocks`, `DeleteBlocks`, `SetCollapsed`, `SetProperty`, `Undo`, `Redo`.
- **Undo** is seqno's own, not Loro's. Each command records its inverse as it runs: a text delta that takes the edit back, "move to the trash" for what it created, the old place for what it moved or deleted, the old value for each property. Each tab has its own undo and redo stacks, so Mod+Z in one tab never takes back what another typed. Typing in one block is one step, every other command is its own step, and edits from other devices are never undone. Text inverses are rebased on every change to their block, so undo removes only this tab's characters. Undo reads only the current state, so it costs the same however long the history is.

### A tree per page (graphs kept in the browser)

`@seqno/graph` has a second layout, `graphV2Layer`, behind the same `Graph` service and the same tests. An open lists the pages from small directory maps and decodes a page's tree only when that page is read, instead of decoding one tree that holds every block. Graphs kept in the browser use it; picked folders stay on one tree until how a synced folder converts is decided. Why, and the numbers, are in [decisions.md](decisions.md).

```
map "titles"      pageId -> title      (a page exists while it has one)
map "days"        pageId -> journal day
map "trashed"     pageId -> true
map "mergedInto"  pageId -> pageId     (same-name pages)
map "pageData"    pageId -> props, propKeys
map "moved"       home key -> true     (blocks that ever moved to another page)
tree "blocks:<pageId>"                  one per page
  block (root)    uuid, text, props, propKeys, collapsed?, created, updated, at?
    block ...
  pointer         ref -> home key       (a block moved in from another page)
  trash (root)    trash: true
```

- **Moving a block to another page leaves its home node where it is.** The target page gets a pointer node, and the home's `at` names it. The block shows only where `at` says, its text and children stay on the home node, and two devices moving it to two pages end up with the last writer of `at`.
- **Same-name pages merge through `mergedInto`.** The surviving page shows the other's tree after its own; nothing moves.
- **A day's journal has a fixed id**, `journalPageId(day)`, so every device's "today" is one page and one tree.
- **Repair after a commit or merge looks only at what it touched**: same-name pages among the touched pages, and cycles among the touched nodes once some block has moved between pages.
- **Undo** records into the same history from every page tree and the directory maps. `convertOneTree` turns a one-tree graph into this layout, byte for byte the same on every device.
- **On disk** the edit log sits under `edit-log/`, and `edit-log/layout` marks the folder as this layout. A browser graph without the marker converts when it opens: the converted snapshot is read back and checked against the one-tree files page by page, then the marker goes in and the one-tree files go away. A picked folder with the marker doesn't open in this build.

## Edit log and sync

| File                                 | Written by                | Holds                                                                                                            |
| ------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `updates/<deviceId>/<peer>-<n>.loro` | that device only          | its own new ops. `peer` is the session's peer id and `n` the first op counter in the file, so names never repeat |
| `snapshots/<hash>.loro`              | the device that compacted | the whole doc. `hash` is sha256 of the writer's device id and the bytes                                          |
| `seen/<deviceId>.json`               | that device only          | merge progress, verified snapshots, membership, history choice and mirror writer claim                           |

Each sync pass: list the folder, read the `seen` files, merge new files, check snapshots, write its own `seen`, maybe compact, maybe delete. Into an empty graph, the first pass imports the newest snapshot the `seen` files list straight away and checks the others on the next pass.

- **Compaction.** With 100 uncovered update files, the vault can write a snapshot. Synced folders wait at least an hour between snapshots and keep at most one unconfirmed snapshot per writer. A graph in browser storage can compact after each 100 files.
- **Deletion.** A device deletes only its own files. Each active member must have merged an update and a confirmed snapshot must cover it. In a synced folder a different device must have downloaded the snapshot, checked its checksum and recorded that in its `seen` file. Membership comes from update folders and device records. A removed device rejoins when it returns. A single device can explicitly mark a picked folder local and verify its own snapshot by reading it back. A second device or an unreadable device record disables local cleanup.
- **Why one writer per file.** A synced folder has no locks. When two devices write the same file, the folder keeps one version or makes a conflict copy. With one writer per file there is nothing to fight over, and a conflict copy iCloud still makes now and then is just a copy of Loro ops, which merges harmlessly because importing an op twice changes nothing. File names are a peer id and an op counter, so a name is never reused either.
- **iCloud Drive is only the transport.** seqno reads and writes files; the OS uploads and downloads them. So the vault handles what iCloud does: files that are listed but not downloaded yet or evicted again (placeholders), conflict copies, and file names stored in NFD. A file counts only after it reads and decodes with a valid checksum, never because it is listed. Sync file names are plain ASCII, and every write is atomic.
- **Storage.** Chrome, Edge and the [desktop app](../apps/desktop/README.md) use OPFS for graphs in the app profile and the File System Access API for picked folders. Desktop adds native menu and file actions for authorized folders. The planned iOS app would use its own iCloud container.

### Import and the markdown mirror

Opening a folder that has no edit log yet imports its Logseq markdown and Org files (`journals/` and `pages/`, read with the name and date formats in `logseq/config.edn`) and its whiteboards (`whiteboards/*.edn`, one page per board and one block per shape) as one load that undo can't take back. From then on the edit log is the source of truth.

Files are read up to eight at a time and processed in stable path order. The import is a pure function of the files. Ids come from a generator seeded with a hash of every file read, the ops are written under a peer id hashed from the resulting pages, and their times come from the pages too. So two devices that open the same folder before either has synced write byte-identical update files, and Loro keeps one copy. Skipped files stay in a per-profile report. Recovering a text file as a copy creates fresh IDs and rewrites references between the copied blocks.

Two page shapes come from Logseq's files and stay on the page (`Page.format`, `Page.frontMatter`), so the mirror writes each page back the way it was written:

- **Org pages** (`format: "org"`). Each `*` heading is a block, its `:PROPERTIES:` drawer becomes the block's props, `#+key: value` lines become the page's. Block text stays Org text. Everything that reads it asks for the page's dialect: `@seqno/syntax` parses with `dialect: "org"` (`*bold*`, `/italic/`, `_underline_`, `+strike+`, `=verbatim=`, `~code~`, `[[target][label]]`, heading `:tags:`), the index stores an `org` flag per page and takes refs and tags with it, the outliner and the published site get it from `PageDialects`, and the editor shows the props as a drawer. The mirror writes `.org` with stars and drawers.
- **Front matter pages** (`frontMatter: true`). A `---` block of `key: value` lines at the very top is the page's props, read and typed like `key::` ones, and the page properties editor and the mirror write it back as YAML.

The mirror (`apps/web/src/worker/mirror.ts`, on `@seqno/interop`'s writer) keeps the files current from there: one device writes the graph back as Logseq markdown, and each whiteboard as the EDN file Logseq writes, touching only changed files. A canonical Logseq graph round-trips to the same bytes. A file changed outside seqno merges back through `merge-back.ts` once it has been still for 2 s, three ways against the text seqno last wrote there, which the device keeps in IndexedDB (`seqno-mirror`). `writer.ts` picks the writing device from the claims in the folder's seen files. Each import marks its first commit `seqno:import`. A lone device can follow the folder's history after saving its copy. Competing histories with multiple devices pause mirroring for a [choice in Settings](roadmap.md#recovering-a-folder). Before switching, the device writes and reads back its recovery snapshot.

## Index

SQLite holds everything reads need: pages, names and aliases, tags, namespaces, properties, blocks, tasks, refs, and an FTS5 table for full text. It runs as sqlite-wasm in the worker (node:sqlite in tests).

- **A rebuildable cache.** Each saved image includes a schema version and the Loro version it reflects. The index can catch up from an older version of the same graph. An incompatible image is rebuilt from the graph. The index stays on the device and uses `journal_mode=memory` and `synchronous=off`.
- **In memory, saved whole to OPFS.** An open restores the edit log into the graph without events and shows the page list and the first page. Behind that, it loads the graph's saved index (`indexes/<graph>.sqlite` in OPFS, for picked folders too) and rewrites the pages that changed since the Loro version stamped in it, plus the pages the file still marks unwritten. With no usable file it fills from the graph's state: every page's name in one write, each marked unwritten, then one page per write in graph order, clearing its mark and stepping aside after each page. The fill, its catch-up and the graph's walk of every page run as `background` tasks (`scheduler.postTask`) and the tabs' requests as `user-visible` ones, so the tabs' reads go first. An edit that lands meanwhile on a page it can't write yet marks that page unwritten again. Since every image says which pages it still owes, a fill can be saved part-way and go on from there. Page watches can render while the index fills. Reference, page-statistics and graph watches wait for it. Renames and Backspace merges wait for it. Fresh blocks enter SQLite in batches of up to 256. When a reopened database already has a contiguous SQLite image, saving copies it directly to JavaScript. The index is saved after a fill or catch-up, when index writes go quiet and enough pages changed to be worth a save, and when a tab closes. The tabs start the worker with `extendedLifetime`, so when the last tab closes or reloads it lives on long enough (up to 30 s in Chrome) to finish that save, and a reloaded tab reopens the graph in the same worker once it's saved. A long fill also saves its progress each time the pages it has written double (from a sixteenth of them), so a cut-off one loses at most half its work; a reload mid-fill saves where it got to and the reopen writes only the pages left. `opfs-sahpool` is out: it needs sync access handles, which the SharedWorker core doesn't get.
- **Live queries re-run only when touched.** Each query lists the keys it reads, such as `tag:database`, `task.status` or `text`. Each write compares a block's old and new refs, tags, task and properties, and wakes only the keys that changed. Typing plain words touches only `text` and `updated`. Backlinks, unlinked references, block reference counts and page stats are live the same way. Each page row keeps its backlink count, which the indexer adjusts as links, moves and names change, so page stats read stored counts instead of counting every page again.
- **Search** matches page names and aliases by substring, and block text through FTS5 with the last word as a prefix. User text is always quoted, so FTS syntax in it can't break the query.

## Queries

The same query in both syntaxes:

```
{{query (and (task todo) (not (under (task doing))))}}
{{query LIST WHERE task.status = todo AND NOT UNDER (task.status = doing)}}
```

- **Logseq-style first.** Logseq's simple queries paste in and run unchanged. seqno adds typed fields (`task.deadline <= +7d`), `sort-by`, `group-by`, `view`, `limit`, `under` and `child-of`.
- **Dataview-style second.** `LIST | TABLE | BOARD ... WHERE ... SORT ... GROUP BY ... LIMIT` parses to the same AST. Text that isn't Logseq syntax is tried as Dataview.
- **Logseq advanced queries** (`#+BEGIN_QUERY`) are translated by pattern. What can't be translated becomes a "convert me" block that keeps the original and says why.
- **Typed AST to SQL.** The AST is an Effect Schema with a fixed set of public fields (`page`, `page.day`, `tag`, `task.status`, `property.x`, `updated`, ...). One file maps fields to tables. `under` compiles to a recursive CTE, and page names also match aliases.
- **`WatchQuery`** parses the text and asks the index to compile and watch the query. The index matches changed keys, then checks the old and new values of a single edited block before running SQL again.

## Plugins

Logseq marketplace plugins run unchanged. Each one is an iframe on its own origin (Logseq's R2 mirror) that talks to `@seqno/plugins` in the tab through `@logseq/libs`'s postMessage protocol:

```
plugin iframe ── api:call ──▶ host ──▶ Logseq API in seqno ──▶ CoreClient (Dispatch, GetPage, WatchQuery …)
              ◀── reply ────
              ◀── hooks ──── route changes, theme mode, WatchChanges (every committed edit), slots
              ── provideUI ▶ toolbar items, {{renderer}} slots, floating windows (sanitized HTML)
```

What a plugin registers (toolbar items, slash commands, block menu items, shortcuts, themes) lives in atoms the shell reads. The API answers in Logseq's file-graph shapes, so plugins built for Logseq see blocks with `content`, `properties` and numeric ids. Themes are stylesheets: seqno's tokens read Logseq's `--ls-*` variables first.

## Packages

| Side   | Packages                                                                                              | Job                                                  |
| ------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| shared | `@seqno/domain`, `@seqno/rpc`                                                                         | ids, schemas, commands, events; the UI-core contract |
| pure   | `@seqno/syntax`, `@seqno/query`, `@seqno/export`                                                      | markdown parsing, query text to SQL, export formats  |
| core   | `@seqno/graph`, `@seqno/index`, `@seqno/vault`, `@seqno/interop`, `@seqno/git`, `apps/web/src/worker` | everything behind the RPC boundary                   |
| UI     | `apps/web`, `@seqno/outliner`, `@seqno/editor`, `@seqno/pdf`                                          | what you see and type into                           |
| tools  | `@seqno/sync-sim`, `@seqno/e2e`, `@seqno/lint`                                                        | sync simulator, browser flows, lint rules            |

The dependency rule: the UI side imports only shared, pure and other UI packages, and reaches the core only through `@seqno/rpc`. The core never imports UI code. Lint enforces it. The full repo map and rules are in [AGENTS.md](../AGENTS.md).
