import {
  IconCopy,
  IconDots,
  IconIndentDecrease,
  IconIndentIncrease,
  IconListCheck,
  IconTrash,
  IconX,
} from "@tabler/icons-react"
import type { TablerIcon } from "@tabler/icons-react"
import type { FocusEvent, KeyboardEvent, MouseEvent, Ref } from "react"
import { createPortal } from "react-dom"
import styles from "./selection-toolbar.css?inline"

interface SelectionToolbarProps {
  readonly ref: Ref<HTMLButtonElement>
  readonly count: number
  readonly onCopy: () => void
  readonly onIndent: (direction: "Indent" | "Outdent") => void
  readonly onCycle: () => void
  readonly onDelete: () => void
  readonly onMore: ((x: number, y: number) => void) | undefined
  readonly onClear: () => void
  readonly onReturn: () => void
  readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void
}

export const SelectionToolbar = ({
  ref,
  count,
  onCopy,
  onIndent,
  onCycle,
  onDelete,
  onMore,
  onClear,
  onReturn,
  onBlur,
}: SelectionToolbarProps) => {
  const actions: Array<{
    readonly label: string
    readonly icon: TablerIcon
    readonly run: (event: MouseEvent<HTMLButtonElement>) => void
    readonly menu?: boolean
  }> = [
    { label: "Copy blocks", icon: IconCopy, run: onCopy },
    {
      label: "Outdent",
      icon: IconIndentDecrease,
      run: () => {
        onIndent("Outdent")
      },
    },
    {
      label: "Indent",
      icon: IconIndentIncrease,
      run: () => {
        onIndent("Indent")
      },
    },
    { label: "Cycle task marker", icon: IconListCheck, run: onCycle },
  ]

  if (onMore !== undefined) {
    actions.push({
      label: "More block actions",
      icon: IconDots,
      menu: true,
      run: (event) => {
        const box = event.currentTarget.getBoundingClientRect()
        onMore(box.left + box.width / 2, box.top)
      },
    })
  }

  actions.push(
    { label: "Delete selected blocks", icon: IconTrash, run: onDelete },
    { label: "Clear selection", icon: IconX, run: onClear },
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault()
      onReturn()

      return
    }

    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return
    }

    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll("button")]
    const index = event.target instanceof HTMLButtonElement ? buttons.indexOf(event.target) : -1
    const step = event.key === "ArrowRight" ? 1 : -1
    buttons[(index + step + buttons.length) % buttons.length]?.focus()
  }

  return createPortal(
    <div
      className="seqno-selection-toolbar"
      role="toolbar"
      aria-label="Selected blocks"
      aria-keyshortcuts="Alt+F10"
      tabIndex={-1}
      data-keeps-selection
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      onMouseDown={(event) => {
        event.preventDefault()
      }}
    >
      <style href="@seqno/selection-toolbar" precedence="default">
        {styles}
      </style>
      <span>{count} selected</span>
      {actions.map(({ label, icon: Icon, run, menu }, index) => (
        <button
          key={label}
          ref={index === 0 ? ref : undefined}
          type="button"
          tabIndex={index === 0 ? 0 : -1}
          title={label}
          aria-label={label}
          aria-haspopup={menu === true ? "menu" : undefined}
          onClick={run}
        >
          <Icon size={18} aria-hidden />
        </button>
      ))}
    </div>,
    document.body,
  )
}
