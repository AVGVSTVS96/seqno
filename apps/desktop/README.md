# seqno for desktop

From the repository root, run `pnpm install` and `pnpm --filter @seqno/desktop dev`. The first launch downloads Electron. Launch the same build again with `pnpm --filter @seqno/desktop start`.

Choose **Getting started** to try a demo. To open Markdown files on disk, choose **Open a folder** and select a copy of your Logseq graph. seqno writes edits back to that folder. The same web worker handles imports, saves and indexing on desktop.

The renderer loads from the bundled files at `seqno://app/`. Demo graphs and settings live in Electron's profile, separate from your browser. Plugins need a network connection on desktop because Chromium's Cache API cannot store `seqno://` URLs. There is no packaged installer or automatic updater.

After building, run `pnpm --filter @seqno/desktop smoke` to open an isolated profile, edit a journal, reload it and open All graphs. On headless Linux, use `xvfb-run -a pnpm --filter @seqno/desktop smoke`.
