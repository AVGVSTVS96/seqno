import {
  RegistryContext,
  useAtom,
  useAtomMount,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react"
import { cancelChecking, updatesChecking } from "@seqno/plugins"
import { importReport, mirrorReportClosed, mirrorStatus, pagesMadeElsewhere } from "../../atoms.ts"
import { IconAlertCircle, IconLoader2, IconX } from "@tabler/icons-react"
import { useContext, useState } from "react"
import { Option } from "effect"
import { AsyncResult, Atom } from "effect/reactivity"
import type { AtomRegistry } from "effect/reactivity"
import { logseq, names } from "@seqno/dom"
import { settingsDialogId, settingsTab } from "./state.ts"
import { openDialog } from "./popover.tsx"
import { HistoryNotice } from "./Devices.tsx"
import { homepage } from "../../version.ts"

interface Notice {
  readonly id: number
  readonly message: string
}

const shownFor = 2000

export const notices = Atom.make<readonly Notice[]>([]).pipe(Atom.keepAlive)

let lastId = 0

export const notify = (registry: AtomRegistry.AtomRegistry, message: string) => {
  lastId += 1
  const id = lastId
  registry.update(notices, (shown) => [
    ...shown.filter((notice) => notice.message !== message),
    { id, message },
  ])
  setTimeout(() => {
    registry.update(notices, (shown) => shown.filter((notice) => notice.id !== id))
  }, shownFor)
}

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`)

const ImportReport = () => {
  const [skipped, setSkipped] = useAtom(importReport)
  const setTab = useAtomSet(settingsTab)

  if (skipped.length === 0) {
    return null
  }

  return (
    <div className={names(logseq("notice").className, "notice-report")} role="alert">
      <IconAlertCircle className="notice-icon" size={20} stroke={2} aria-hidden />
      <div className="notice-message">
        <p className="notice-title">
          The import left out or changed {files(new Set(skipped.map((file) => file.path)).size)}
        </p>
        <ul className="notice-list">
          {skipped.map((file) => (
            <li key={`${file.path} ${file.reason}`}>
              <code>{file.path}</code> {file.reason}
            </li>
          ))}
        </ul>
        {skipped.some((file) => file.copy !== undefined) ? (
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setTab("version-control")
              openDialog(settingsDialogId)
              setSkipped([])
            }}
          >
            Review skipped files
          </button>
        ) : null}
      </div>
      <button
        type="button"
        className="notice-close"
        aria-label="Close"
        onClick={() => {
          setSkipped([])
        }}
      >
        <IconX size={18} stroke={2} aria-hidden />
      </button>
    </div>
  )
}

const MirrorReport = () => {
  const status = Option.getOrNull(AsyncResult.value(useAtomValue(mirrorStatus)))
  const [closed, setClosed] = useAtom(mirrorReportClosed)

  if (status === null) {
    return null
  }

  const { left, failed, paused } = status
  const key = JSON.stringify({ left, failed, paused })

  if ((left.length === 0 && failed.length === 0 && paused === null) || closed === key) {
    return null
  }

  return (
    <div className="notice notice-report" role="alert" data-mirror-report>
      <IconAlertCircle className="notice-icon" size={20} stroke={2} aria-hidden />
      <div className="notice-message">
        {paused === null ? null : <p className="notice-title">{paused}</p>}
        {failed.length === 0 ? null : (
          <ul className="notice-list">
            {failed.map((file) => (
              <li key={file.path}>
                Write to the file <code>{file.path}</code> failed, {file.reason}
              </li>
            ))}
          </ul>
        )}
        {left.length === 0 ? null : (
          <>
            <p className="notice-title">seqno didn&apos;t write {files(left.length)}</p>
            <ul className="notice-list">
              {left.map((file) => (
                <li key={file.path}>
                  <code>{file.path}</code> {file.reason}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <button
        type="button"
        className="notice-close"
        aria-label="Close"
        onClick={() => {
          setClosed(key)
        }}
      >
        <IconX size={18} stroke={2} aria-hidden />
      </button>
    </div>
  )
}

const CheckingUpdates = () => {
  const registry = useContext(RegistryContext)
  const checking = useAtomValue(updatesChecking)

  if (checking === null || checking.auto) {
    return null
  }

  return (
    <div {...logseq("notice")} data-checking-updates>
      <IconLoader2 className="notice-icon notice-spin" size={20} stroke={2} aria-hidden />
      <div className="notice-message">
        <p className="notice-title">Checking for plugin updates ...</p>
        {checking.current === null ? null : <p className="notice-detail">{checking.current}...</p>}
      </div>
      <button
        type="button"
        className="notice-close"
        aria-label="Close"
        onClick={() => {
          cancelChecking(registry)
        }}
      >
        <IconX size={18} stroke={2} aria-hidden />
      </button>
    </div>
  )
}

const Moved = () => {
  const [closed, setClosed] = useState(false)

  if (closed || window.location.hostname !== "seqno.vercel.app") {
    return null
  }

  return (
    <div className="notice notice-report" data-moved>
      <IconAlertCircle className="notice-icon" size={20} stroke={2} aria-hidden />
      <div className="notice-message">
        <p className="notice-title">seqno has moved to seqno.app</p>
        <p className="notice-detail">
          Open your folder again there. Edits to the demo graphs stay at this address.
        </p>
        <button
          type="button"
          className="button-secondary"
          onClick={() => {
            window.location.assign(`${homepage}/app/`)
          }}
        >
          Open seqno.app
        </button>
      </div>
      <button
        type="button"
        className="notice-close"
        aria-label="Close"
        onClick={() => {
          setClosed(true)
        }}
      >
        <IconX size={18} stroke={2} aria-hidden />
      </button>
    </div>
  )
}

export const Notices = () => {
  useAtomMount(pagesMadeElsewhere)
  const [shown, setShown] = useAtom(notices)

  return (
    <output {...logseq("notices")} aria-live="polite">
      <Moved />
      <HistoryNotice />
      <ImportReport />
      <MirrorReport />
      <CheckingUpdates />
      {shown.map((notice) => (
        <div key={notice.id} {...logseq("notice")}>
          <IconAlertCircle className="notice-icon" size={20} stroke={2} aria-hidden />
          <p className="notice-message">{notice.message}</p>
          <button
            type="button"
            className="notice-close"
            aria-label="Close"
            onClick={() => {
              setShown(shown.filter((other) => other.id !== notice.id))
            }}
          >
            <IconX size={18} stroke={2} aria-hidden />
          </button>
        </div>
      ))}
    </output>
  )
}
