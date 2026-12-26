import { realpath, stat } from "node:fs/promises"
import { basename, isAbsolute, join, relative } from "node:path"
import { ipcMain, shell } from "electron"

export const graphFolders = (local: (url: string) => boolean) => {
  const folders = new Map<string, string | null>()

  const remember = (access: { readonly filePath?: string; readonly isDirectory?: boolean }) => {
    if (
      access.isDirectory === true &&
      access.filePath !== undefined &&
      isAbsolute(access.filePath)
    ) {
      const name = basename(access.filePath)
      const known = folders.get(name)

      folders.set(name, known === undefined || known === access.filePath ? access.filePath : null)
    }
  }

  const pageFile = async (graph: string, file: string) => {
    const folder = folders.get(graph)
    const parts = file.split("/")

    if (
      folder === null ||
      folder === undefined ||
      !/\.(?:md|markdown|org)$/iu.test(file) ||
      parts.some((part) => !part || part.startsWith(".") || /[\\:\0]/u.test(part))
    ) {
      return null
    }

    const root = await realpath(folder)
    const path = join(root, ...parts)
    const resolved = await realpath(path)

    if (relative(path, resolved) !== "" || !(await stat(resolved)).isFile()) {
      return null
    }

    return resolved
  }

  ipcMain.handle("seqno:page-file", async (event, ...args: readonly unknown[]) => {
    const [graph, file, action] = args

    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Electron IPC accepts untyped values from the renderer
    const valid = typeof graph === "string" && typeof file === "string"

    if (
      event.senderFrame !== event.sender.mainFrame ||
      !local(event.senderFrame.url) ||
      !valid ||
      (action !== "reveal" && action !== "open")
    ) {
      return false
    }

    const path = await pageFile(graph, file).catch(() => null)

    if (path === null) {
      return false
    }

    if (action === "reveal") {
      shell.showItemInFolder(path)

      return true
    }

    return (await shell.openPath(path)) === ""
  })

  return remember
}
