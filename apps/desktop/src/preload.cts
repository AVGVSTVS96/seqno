import type * as Electron from "electron"

declare const require: (module: "electron") => typeof Electron

const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("seqnoDesktop", {
  pageFile: async (graph: string, path: string, action: "reveal" | "open") =>
    (await ipcRenderer.invoke("seqno:page-file", graph, path, action)) === true,
})
