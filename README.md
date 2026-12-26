<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/wordmark-dark.svg">
    <img alt="seqno" src="docs/logo/wordmark.svg" height="44">
  </picture>
</h1>

A local-first outliner.

[![check](https://github.com/AVGVSTVS96/seqno/actions/workflows/check.yml/badge.svg)](https://github.com/AVGVSTVS96/seqno/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/showcase-dark.png">
  <img alt="A seqno page with properties, headings, links, tags and nested blocks" src="docs/screenshots/showcase-light.png">
</picture>

A couple of years ago I watched my favorite note-taking app get worse and worse, so I decided to rebuild it on a stack of really nice technologies. seqno looks and feels like Logseq and opens your Logseq graphs. The goal is to keep it as minimal as possible while making it as solid and clean as I can.

<table>
  <tr>
    <td width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/search-dark.png">
        <img alt="The search palette" src="docs/screenshots/search-light.png">
      </picture>
    </td>
    <td width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editing-dark.png">
        <img alt="Linking a page while typing" src="docs/screenshots/editing-light.png">
      </picture>
    </td>
    <td width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sidebar-dark.png">
        <img alt="A page and its references in the sidebar" src="docs/screenshots/sidebar-light.png">
      </picture>
    </td>
  </tr>
  <tr>
    <td align="center">Search</td>
    <td align="center">Linking pages</td>
    <td align="center">References</td>
  </tr>
</table>

## How it works

Every edit goes into a [Loro](https://loro.dev) CRDT log, built so devices merge without conflicts. SQLite runs in a worker as a fast index you can always rebuild.

Built with [TypeScript](https://www.typescriptlang.org) 7, [Effect](https://effect.website) 4, [Loro](https://loro.dev), [SQLite](https://sqlite.org/wasm), [React](https://react.dev) 19, [CodeMirror](https://codemirror.net) 6 and [Vite](https://vite.dev) 8.

More in [architecture](docs/architecture.md), [decisions](docs/decisions.md) and [roadmap](docs/roadmap.md).

## Status

The web app runs in Chrome and Edge. [Desktop test builds](apps/desktop/README.md) are available for macOS, Windows and Linux. Use a copy of your Logseq graph while we test imports and sync. Two-device iCloud Drive sync and iOS are still in progress.

## Try it

Open **[seqno.vercel.app/app](https://seqno.vercel.app/app/)** in Chrome or Edge. The Getting started tour opens, and everything you type stays in your browser. A second demo graph, a developer's notes, is in the graph menu at the top of the left sidebar.

To run it yourself, with Node 24 and pnpm:

```sh
pnpm install
pnpm --filter @seqno/web dev
```

For desktop, run `pnpm --filter @seqno/desktop dev` after installing dependencies. The first launch downloads Electron. Open a graph with **File › Open Graph Folder…** or drop its folder into the window.

**Settings › Version control › Devices and history** shows skipped files, missing history and the devices using a folder. See the [recovery instructions](docs/roadmap.md#recovering-a-folder) before choosing between separate imports.

## Credits

The hero on [seqno's homepage](https://seqno.vercel.app) is directly inspired by the opening screen of [Buzz](https://buzz.xyz), Block's open-source app, and its cursor-shy bees by Wes Billman ([block/buzz#1982](https://github.com/block/buzz/pull/1982)).

## License

[MIT](LICENSE)
