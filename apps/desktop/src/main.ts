import { readdir } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { app, BrowserWindow, dialog, Menu, net, protocol, session, shell } from "electron"
import { graphFolders } from "./files.ts"
import { updates } from "./updates.ts"

const origin = "seqno://app"
const local = (url: string) => url === origin || url.startsWith(`${origin}/`)

protocol.registerSchemesAsPrivileged([
  {
    scheme: "seqno",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])

const serve = async () => {
  const root = join(app.getAppPath(), "dist")
  const files = new Map<string, string>()
  const entries = await readdir(root, { withFileTypes: true, recursive: true })

  for (const entry of entries) {
    if (entry.isFile()) {
      const file = join(entry.parentPath, entry.name)
      const path = relative(root, file).split(sep).map(encodeURIComponent).join("/")
      files.set(`/${path}`, pathToFileURL(file).href)
    }
  }

  protocol.handle("seqno", async (request) => {
    if (!local(request.url) || request.method !== "GET") {
      return new Response(null, { status: 403 })
    }

    const { pathname, search } = new URL(request.url)

    if (pathname.startsWith("/lsp/")) {
      return await net.fetch(
        `https://pub-80f42b85b62c40219354a834fcf2bbfa.r2.dev${pathname.slice(4)}${search}`,
      )
    }

    const page = pathname === "/" || request.headers.get("accept")?.includes("text/html") === true
    const url = files.get(pathname) ?? (page ? files.get("/index.html") : undefined)

    return url === undefined ? new Response(null, { status: 404 }) : await net.fetch(url)
  })
}

const permissions = new Set([
  "fileSystem",
  "clipboard-sanitized-write",
  "fullscreen",
  "persistent-storage",
])

const openLink = (url: string) => {
  if (url.startsWith("https://") || url.startsWith("http://")) {
    void shell.openExternal(url)
  }
}

const openWindow = async () => {
  const window = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 620,
    minHeight: 440,
    title: "seqno",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(app.getAppPath(), "build", "preload.cjs"),
    },
  })

  window.webContents.on("will-navigate", (event) => {
    if (!local(event.url)) {
      event.preventDefault()
      openLink(event.url)
    }
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url)

    return { action: "deny" }
  })

  window.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      message: "Some edits could not be saved.",
      buttons: ["Keep editing", "Discard changes"],
      cancelId: 0,
      defaultId: 0,
    })

    if (choice === 1) {
      event.preventDefault()
    }
  })

  await window.loadURL(`${origin}/`)
}

const installMenu = () => {
  const mac = process.platform === "darwin"
  const check = updates()

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" as const }] : []),
      {
        label: "File",
        submenu: [
          {
            label: "Open Graph Folder…",
            accelerator: "CmdOrCtrl+O",
            click: () => {
              const window = BrowserWindow.getFocusedWindow()

              if (window && local(window.webContents.getURL())) {
                void window.webContents.executeJavaScript(
                  'window.dispatchEvent(new Event("seqno-open-folder"))',
                  true,
                )
              }
            },
          },
          { type: "separator" },
          { role: mac ? "close" : "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          ...(check === null ? [] : [{ label: "Check for Updates…", click: check }]),
          {
            label: "seqno on GitHub",
            click: () => {
              openLink("https://github.com/AVGVSTVS96/seqno")
            },
          },
        ],
      },
    ]),
  )
}

const start = async () => {
  await serve()

  const remember = graphFolders(local)

  session.defaultSession.setPermissionCheckHandler((_, permission, requestingOrigin, details) => {
    const allowed = local(requestingOrigin) && permissions.has(permission)

    if (allowed && permission === "fileSystem") {
      remember(details)
    }

    return allowed
  })

  session.defaultSession.setPermissionRequestHandler((_, permission, grant, details) => {
    const allowed =
      details.isMainFrame && local(details.requestingUrl) && permissions.has(permission)

    if (allowed && permission === "fileSystem" && "filePath" in details) {
      remember(details)
    }

    grant(allowed)
  })

  installMenu()

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit()
    }
  })

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void openWindow()
    }
  })

  await openWindow()
}

const run = async () => {
  try {
    await app.whenReady()

    await start()
  } catch (error) {
    dialog.showErrorBox("Could not open seqno", String(error))
    app.quit()
  }
}

void run()
