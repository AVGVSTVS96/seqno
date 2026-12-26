# @seqno/vault

The core side's edit-log files in a synced folder: each device's Loro update files, snapshots and `seen` acks, plus the rule for when it is safe to compact and delete.

## What's inside

| Export                                                  | What it does                                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Vault`, `layer(config)`                                | `writeUpdate(bytes)` saves one update file named by its peer and op counter. `sync(replica)` lists, downloads, merges, acks, compacts and deletes in one pass.   |
| `Replica`, `loroReplica(doc)`                           | The port a graph implements (`version`, `merge`, `restore`, `snapshot`). `@seqno/graph`'s `vaultReplica` is the real one.                                        |
| `Storage`                                               | The file adapter port: `list`, `read`, `write` (atomic), `remove`, `download`.                                                                                   |
| `layerOpfs`, `layerDirectoryHandle`, `directoryStorage` | Browser adapters for OPFS and for a folder picked with the File System Access API.                                                                               |
| `@seqno/vault/node`                                     | `nodeStorage` and `layerNode` on `node:fs`: temp file, `datasync`, rename.                                                                                       |
| `makeFakeCloud`                                         | A fake iCloud for tests: per-device views, late and out-of-order delivery, placeholders, eviction, conflict copies.                                              |
| `updatePath`, `snapshotPath`, `seenPath`                | The layout: `updates/<device>/<peer>-<n>.loro`, `snapshots/<hash>.loro`, `seen/<device>.json`.                                                                   |
| `editLogDir`, `treePerPageMarker`                       | A graph on the tree-per-page layout keeps those files under `edit-log/` instead, and `edit-log/layout` marks it. The vault itself reads whatever folder it gets. |

- An update file holds one peer's ops and is named after that peer, in the writing device's own folder. That is the session's peer, or the content-hashed peer an import was written with.
- Picked folders use `members: "discover"`. Devices learn about each other from update folders, `seen/` file names and the member lists in those files. A graph in OPFS has only its local device.
- `synced: false` (a folder no other device sees, like OPFS) makes a snapshot this device wrote count as confirmed at once, so a lone device can compact and delete.
- A device deletes only its own files. An update file goes once every member's `seen` covers it and another device has confirmed a covering snapshot.
- A file that isn't downloaded is never read as empty: it has to pass Loro's checksum, or it waits for the next pass.
- Opening an empty graph imports the newest snapshot straight away (`restore`), picked by the versions the `seen` files list, and takes its version from the graph right after: Loro checks the checksum on import, so decoding it first (`decodeImportBlobMeta`) only repeated that and loaded every history block to count changes. Snapshots that newest one covers are checked on the next pass. A snapshot no `seen` file lists yet is tried after the listed ones. Once anything has been merged into the still-empty graph (updates waiting on a snapshot that wasn't downloaded), importing a snapshot also applies them, so the vault decodes snapshots first again, as before.
- Who wrote a snapshot comes from the `seen` file that lists it (only a device's own file, never a conflict copy), or from its name's hash when no `seen` file lists it.

## Tests

The browser tests drive headless Google Chrome, so it has to be installed.

```sh
pnpm test --project @seqno/vault
```

### iCloud Drive on macOS

The desktop build at `4ee8c8f` ran on an Apple silicon Mac (macOS 26.6.1) and a fresh macOS 26.6.2 VM. Each had a separate app profile and iCloud Drive client signed in to the same Apple Account. Each opened its own iCloud copy of the graph. Sharing the host's graph folder directly with the VM would skip iCloud.

Repeat the test with a disposable graph.

1. Edit a block on each Mac. Check both edits appear on both screens and two devices appear in `seen/`.
2. Disconnect one Mac. Append distinct text to the same block on each Mac. Reload the offline copy and check that only its own addition appears there.
3. Reconnect. Check that both additions appear exactly once, in the same order on both Macs. Wait for the Markdown on both sides to match before the next edit. iCloud can skip intermediate file versions.
4. Edit the page in Logseq desktop. Restart both copies of seqno once the new text arrives. Compare the blocks, Markdown, version vectors in `seen/` and checksums of the edit files.

Both copies retained the concurrent edits and the edit from Logseq 0.10.14 after restart. The final check matched 324 operations and identical bytes across 16 updates, two `seen` files and the Markdown page.

In two runs, the blocks matched about 8 and 34 seconds after reconnection. Even with both Macs online, confirming a host edit on the guest's screen and in Markdown took about two minutes. Each Mac still reported `isUploaded: false` for its own `seen` file when the other already had identical bytes. Check the receiving side before diagnosing a lost edit.

### Evicted files

On macOS 26.6.1, Chrome 158 listed an evicted update as an ordinary file (`placeholder: false`) while iCloud reported `notDownloaded`. Reading it through `directoryStorage.read` downloaded the original 672 bytes. The packaged desktop app also recovered an evicted update on reopen. Both checks compared the bytes with a copy taken before eviction.

To repeat the check, use a disposable graph. Wait for iCloud to finish uploading an update in `updates/`, record its checksum, then choose **Remove Download** in Finder. Reopen the graph, check the blocks and compare the checksum after the download completes. Reading the file to check its contents before opening the graph would trigger the download itself.

## Known gaps

- A file that stays corrupt sits in `waiting` forever and holds back compaction on every device.
- The browser can only request a download by reading the file. A directory listing alone cannot tell the app whether the bytes are available.
