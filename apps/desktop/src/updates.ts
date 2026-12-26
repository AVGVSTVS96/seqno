import { existsSync } from "node:fs"
import { join } from "node:path"
import { app, dialog } from "electron"
import updater from "electron-updater"

const hour = 60 * 60 * 1000

const inform = (message: string) => {
  void dialog.showMessageBox({ type: "info", title: "seqno updates", message })
}

export const updates = () => {
  if (
    !app.isPackaged ||
    !existsSync(join(process.resourcesPath, "app-update.yml")) ||
    (process.platform === "linux" && process.env["APPIMAGE"] === undefined)
  ) {
    return null
  }

  const { autoUpdater } = updater
  let ready: string | null = null
  let checking = false
  let manual = false

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on("error", (error) => {
    console.warn("Could not update seqno", error)
  })

  const check = async (requested: boolean) => {
    if (ready !== null) {
      if (requested) {
        inform(`seqno ${ready} will install when you quit.`)
      }

      return
    }

    manual ||= requested

    if (checking) {
      return
    }

    checking = true

    try {
      const result = await autoUpdater.checkForUpdates()

      if (result?.downloadPromise) {
        await result.downloadPromise
        ready = result.updateInfo.version
        inform(`seqno ${ready} will install when you quit.`)
      } else if (manual) {
        inform(result === null ? "Updates are unavailable for this build." : "seqno is up to date.")
      }
    } catch {
      if (manual) {
        inform("Could not check for or download updates. Try again later.")
      }
    } finally {
      checking = false
      manual = false
    }
  }

  setTimeout(() => {
    void check(false)
  }, 15_000).unref()

  setInterval(() => {
    void check(false)
  }, 6 * hour).unref()

  return () => {
    void check(true)
  }
}
