import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { IconAlertCircle, IconX } from "@tabler/icons-react"
import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { useState } from "react"
import type { SyncAction, SyncStatus } from "@seqno/rpc"
import { changeSync, syncStatus } from "../../atoms.ts"
import { openDialog } from "./popover.tsx"
import { settingsDialogId, settingsTab } from "./state.ts"

const useSync = () => Option.getOrNull(AsyncResult.value(useAtomValue(syncStatus)))

const warning = (status: SyncStatus) => {
  if (status.problem !== null) {
    return status.problem
  }

  if (status.waiting.length > 0) {
    return "Some edit history is missing. Download or restore the listed files."
  }

  return status.alternatives.length === 0 ? null : "This folder contains separate imports."
}

export const HistoryNotice = () => {
  const status = useSync()
  const [closed, setClosed] = useState<string | null>(null)
  const setTab = useAtomSet(settingsTab)
  const message = status === null ? null : warning(status)

  if (message === null || message === closed) {
    return null
  }

  return (
    <div className="notice notice-report" role="alert">
      <IconAlertCircle className="notice-icon" size={20} aria-hidden />
      <div className="notice-message">
        <p className="notice-title">{message}</p>
        <button
          type="button"
          className="button-secondary"
          onClick={() => {
            setTab("version-control")
            openDialog(settingsDialogId)
          }}
        >
          Review history
        </button>
      </div>
      <button
        type="button"
        className="notice-close"
        aria-label="Close"
        onClick={() => {
          setClosed(message)
        }}
      >
        <IconX size={18} aria-hidden />
      </button>
    </div>
  )
}

const Confirm = ({
  label,
  detail,
  action,
}: {
  readonly label: string
  readonly detail: string
  readonly action: SyncAction
}) => {
  const change = useAtomSet(changeSync)
  const [pending, setPending] = useState(false)

  if (!pending) {
    return (
      <button
        type="button"
        className="button-secondary"
        onClick={() => {
          setPending(true)
        }}
      >
        {label}
      </button>
    )
  }

  return (
    <div>
      <p>{detail}</p>
      <button
        type="button"
        className="button-primary"
        onClick={() => {
          setPending(false)
          change(action)
        }}
      >
        {label}
      </button>{" "}
      <button
        type="button"
        className="button-secondary"
        onClick={() => {
          setPending(false)
        }}
      >
        Cancel
      </button>
    </div>
  )
}

const memberState = (member: SyncStatus["members"][number]) => {
  if (member.removed) {
    return "Removed"
  }

  if (member.separate) {
    return "Separate import"
  }

  return member.caughtUp ? "Caught up" : "Waiting for edits"
}

export const Devices = () => {
  const status = useSync()
  const change = useAtomSet(changeSync)

  if (
    status === null ||
    (status.members.length === 0 && status.skipped.length === 0 && status.recovered === null)
  ) {
    return null
  }

  const message = warning(status)
  const ready = status.waiting.length === 0 && status.problem === null

  return (
    <section className="graph-devices" aria-label="Devices and history">
      <h3>Devices and history</h3>
      {message === null ? null : (
        <div className="history-warning">
          <p>{message}</p>
          {status.waiting.map((path) => (
            <code key={path}>{path}</code>
          ))}
          {ready && status.lineage !== null && status.alternatives.length > 0 ? (
            <Confirm
              key={status.lineage}
              label="Use the history open here"
              detail="All devices will follow this copy. Other copies are saved in snapshots/recovery/ when those devices switch. Their edits won't be merged automatically."
              action={{ _tag: "KeepHistory", root: status.lineage, other: status.alternatives }}
            />
          ) : null}
        </div>
      )}
      {status.skipped.length === 0 ? null : (
        <>
          <h3>Skipped files</h3>
          <p>Import a copy to make a separate page and leave the original file unchanged.</p>
          {status.skipped.map((file) => (
            <div className="graph-device" key={file.path}>
              <div>
                <code>{file.path}</code>
                {file.reason}
              </div>
              {file.copy === undefined ? null : (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => {
                    change({ _tag: "RecoverImport", path: file.path })
                  }}
                >
                  Import a copy
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {status.recovered === null ? null : <p role="status">Created {status.recovered}</p>}
      {status.members.map((member) => (
        <div className="graph-device" key={member.device}>
          <div>
            {member.device === status.device ? "This device" : memberState(member)}
            <code>{member.device}</code>
          </div>
          {member.device === status.device ? null : member.removed ? (
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                change({
                  _tag: "SetMember",
                  device: member.device,
                  removed: false,
                })
              }}
            >
              Restore device
            </button>
          ) : (
            <Confirm
              label="Remove device"
              detail="Cleanup will stop waiting for this device. It will rejoin when it opens the folder again."
              action={{ _tag: "SetMember", device: member.device, removed: true }}
            />
          )}
        </div>
      ))}
      <p>
        {status.updates} update files.{" "}
        {status.unconfirmed > 0 && !status.localOnly
          ? "Cleanup is waiting for another device to verify the snapshot."
          : null}
      </p>
      {status.backup === null ? null : (
        <p>
          To recover the previous copy, copy this file into the snapshots/ directory of an empty
          folder and open that folder.<code>{status.backup}</code>
        </p>
      )}
      <div className="device-actions">
        {status.members.length === 1 ? (
          status.localOnly ? (
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                change({ _tag: "SetLocalOnly", enabled: false })
              }}
            >
              Use with sync
            </button>
          ) : (
            <Confirm
              label="Keep this folder local"
              detail="Only use this for a folder outside iCloud, Dropbox or other sync services. This device will remove updates after verifying its own snapshot."
              action={{ _tag: "SetLocalOnly", enabled: true }}
            />
          )
        ) : null}
        <button
          type="button"
          className="button-secondary"
          onClick={() => {
            change({ _tag: "RetrySync" })
          }}
        >
          Check again
        </button>
      </div>
    </section>
  )
}
