# seqno for desktop

[Desktop workflow runs](https://github.com/AVGVSTVS96/seqno/actions/workflows/desktop.yml) provide test builds. Open a successful manual run and download the artifact for your system. These builds are unsigned. macOS and Windows may prevent them from opening.

| System                        | Installer                                                           | Updates                              |
| ----------------------------- | ------------------------------------------------------------------- | ------------------------------------ |
| macOS, Apple silicon or Intel | Open the matching arm64 or x64 DMG and drag seqno into Applications | Signed releases use the matching ZIP |
| Windows x64                   | Run the EXE                                                         | Automatic                            |
| Linux x64                     | Make the AppImage executable and launch it                          | Automatic                            |
| Debian or Ubuntu x64          | Install the DEB with your package manager                           | Install a newer DEB manually         |

## Open a graph

Choose **Getting started** for a demo. To try your notes, use a copy of the graph. seqno writes edits to the folder you choose.

- Choose **File › Open Graph Folder…** (Cmd+O on Mac, Ctrl+O elsewhere), or drop a graph folder into the window.
- Use the page menu to **Show in folder** or **Open in default app**. These actions apply to Markdown and Org files in a folder you granted access to. Two open folders with the same name can make the path ambiguous. In that case seqno refuses the action.
- Check **Settings › Version control › Devices and history** for [recovery options](../../docs/roadmap.md#recovering-a-folder).

The bundled app loads at `seqno://app/` and uses the web app's core worker. Demo graphs and settings live in Electron's profile, separate from your browser. Plugins need a network connection because Chromium's Cache API cannot store `seqno://` URLs.

## Build and test

From the repository root, use Node 24 and run `pnpm install`. The first launch downloads Electron.

```sh
pnpm --filter @seqno/desktop dev
pnpm --filter @seqno/desktop package
pnpm --filter @seqno/desktop smoke:packaged
```

Use `start` to launch a previous development build and `smoke` to test it. Packaging creates installers in `apps/desktop/release/` for the host system. The packaged smoke test launches the unpacked app in an isolated profile, edits a demo and a real folder, reloads and checks the saved files. It intercepts the final calls that would open other programs. On headless Linux, prefix the test command with `xvfb-run -a`.

## Release

Run the desktop workflow manually to test packaging on all three systems without publishing. For a release, set the version in [package.json](package.json), commit it, and push a matching `vX.Y.Z` tag. The [release workflow](../../.github/workflows/desktop.yml) requires these repository secrets.

- macOS signing uses `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD`. Notarization uses `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_SPECIFIC_PASSWORD`.
- Windows signing uses `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`.

After all three packaged apps pass their smoke tests, the workflow creates a **draft** GitHub release. Test installation and upgrading from the previous version before publishing. Keep the ZIP files, block maps and `latest*.yml` files alongside the installers.

Eligible builds check published GitHub releases 15 seconds after startup and every six hours. **Help › Check for Updates…** checks immediately. A downloaded update installs on normal quit. Drafts and workflow artifacts do not reach the update feed.
