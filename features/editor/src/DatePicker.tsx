import { logseq } from "@seqno/dom"
import type { Repeater } from "@seqno/syntax"
import { IconChevronDown, IconX } from "@tabler/icons-react"
import { useState } from "react"
import type { KeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { clockTime, shiftDays, shiftMonths } from "./dates.ts"
import { closeDatePicker, planned, repeatUnits, submitDate } from "./planning.ts"
import type { DatePickerFrame, RepeatUnit } from "./planning.ts"

const weekdays = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const

const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate()

export const monthGrid = (month: Date): ReadonlyArray<readonly Date[]> => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const start = shiftDays(first, -first.getDay())

  return Array.from({ length: 6 }, (_row, week) =>
    Array.from({ length: 7 }, (_cell, day) => shiftDays(start, week * 7 + day)),
  )
}

const monthTitle = (month: Date) =>
  month.toLocaleString("en-US", { month: "long", year: "numeric" })

const focus = (element: HTMLElement | null) => element?.focus({ preventScroll: true })

const focusReplacement = (element: HTMLElement | null) => {
  if (element !== null && element.ownerDocument.activeElement === element.ownerDocument.body) {
    focus(element)
  }
}

const moveDay = (day: Date, key: string, shift: boolean) => {
  switch (key) {
    case "ArrowLeft": {
      return shiftDays(day, -1)
    }

    case "ArrowRight": {
      return shiftDays(day, 1)
    }

    case "ArrowUp": {
      return shiftDays(day, -7)
    }

    case "ArrowDown": {
      return shiftDays(day, 7)
    }

    case "Home": {
      return shiftDays(day, -day.getDay())
    }

    case "End": {
      return shiftDays(day, 6 - day.getDay())
    }

    case "PageUp": {
      return shiftMonths(day, shift ? -12 : -1)
    }

    case "PageDown": {
      return shiftMonths(day, shift ? 12 : 1)
    }

    default: {
      return null
    }
  }
}

const isUnit = (value: string): value is RepeatUnit => repeatUnits.some((unit) => unit === value)

const Remove = ({ label, onClick }: { readonly label: string; readonly onClick: () => void }) => (
  <button type="button" className="sq-date-remove" aria-label={label} onClick={onClick}>
    <IconX size={20} stroke={2} aria-hidden />
  </button>
)

export const DatePicker = ({
  frame,
  onSubmit,
}: {
  readonly frame: DatePickerFrame
  readonly onSubmit: () => void
}) => {
  const { kind, view, dom } = frame
  const [now] = useState(() => new Date())

  const [initial] = useState(() => planned(view.state.doc.toString(), kind))
  const [chosen, setChosen] = useState(initial?.date ?? now)
  const [time, setTime] = useState(initial?.time ?? null)
  const [repeater, setRepeater] = useState<Repeater | null>(initial?.repeater ?? null)

  const close = () => {
    view.dispatch({ effects: closeDatePicker.of(null) })
    view.focus()
  }

  const submit = () => {
    submitDate(view, kind, { date: chosen, time, repeater })
    onSubmit()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()

    if (event.key === "Escape") {
      event.preventDefault()
      close()
    } else if (
      (event.key === "Enter" && event.target instanceof HTMLInputElement) ||
      ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLTableCellElement)
    ) {
      event.preventDefault()
      submit()
    } else if (event.target instanceof HTMLTableCellElement) {
      const next = moveDay(chosen, event.key, event.shiftKey)

      if (next !== null) {
        event.preventDefault()
        setChosen(next)
      }
    }
  }

  return createPortal(
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the dialog handles Escape and Enter for all its controls
    <div
      {...logseq("sq-date")}
      role="dialog"
      aria-label={kind === "SCHEDULED" ? "Scheduled date" : "Deadline date"}
      onKeyDown={onKeyDown}
    >
      <div {...logseq("sq-date-calendar")}>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- a date grid is a table with role grid: https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/ */}
        <table role="grid" aria-label={monthTitle(chosen)}>
          <thead>
            <tr>
              <th {...logseq("sq-date-turn-cell", "prev")}>
                <button
                  type="button"
                  className="sq-date-turn"
                  aria-label="Previous month"
                  onClick={() => {
                    setChosen(shiftMonths(chosen, -1))
                  }}
                >
                  {"<"}
                </button>
              </th>
              <th colSpan={5} aria-live="polite" {...logseq("sq-date-month")}>
                {monthTitle(chosen)}
              </th>
              <th {...logseq("sq-date-turn-cell", "next")}>
                <button
                  type="button"
                  className="sq-date-turn"
                  aria-label="Next month"
                  onClick={() => {
                    setChosen(shiftMonths(chosen, 1))
                  }}
                >
                  {">"}
                </button>
              </th>
            </tr>
            <tr>
              {weekdays.map((day) => (
                <th key={day} {...logseq("sq-date-weekday")}>
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {monthGrid(chosen).map((week) => (
              <tr key={week[0]?.toDateString()}>
                {week.map((day) => {
                  const selected = sameDay(day, chosen)
                  const inMonth = day.getMonth() === chosen.getMonth()

                  return (
                    <td
                      key={day.toDateString()}
                      aria-selected={selected}
                      aria-current={sameDay(day, now) ? "date" : undefined}
                      tabIndex={selected ? 0 : -1}
                      ref={selected ? focus : undefined}
                      data-off={!inMonth || undefined}
                      {...logseq("sq-date-day", { inMonth, chosen: selected })}
                      onClick={() => {
                        setChosen(day)
                      }}
                    >
                      {day.getDate()}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sq-date-options">
        <p className="sq-date-label">Time:</p>
        {time === null ? (
          <button
            type="button"
            ref={focusReplacement}
            className="sq-date-add"
            onClick={() => {
              setTime(clockTime(now))
            }}
          >
            Add time
          </button>
        ) : (
          <div className="sq-date-row">
            <input
              ref={focusReplacement}
              className="sq-date-input sq-date-time"
              aria-label="Time"
              value={time}
              onChange={(event) => {
                setTime(event.currentTarget.value)
              }}
            />
            <Remove
              label="Remove time"
              onClick={() => {
                setTime(null)
              }}
            />
          </div>
        )}
        <p className="sq-date-label">Repeater:</p>
        {repeater === null ? (
          <button
            type="button"
            ref={focusReplacement}
            className="sq-date-add"
            onClick={() => {
              setRepeater({ kind: ".+", amount: 1, unit: "d" })
            }}
          >
            Add repeater
          </button>
        ) : (
          <div className="sq-date-row">
            <input
              ref={focusReplacement}
              className="sq-date-input sq-date-count"
              aria-label="Repeat every"
              inputMode="numeric"
              value={repeater.amount}
              onChange={(event) => {
                const digits = /^\s*\d+/u.exec(event.currentTarget.value)?.[0]
                setRepeater({ ...repeater, amount: Math.max(1, Number(digits ?? 1)) })
              }}
            />
            <span className="sq-date-select">
              <select
                className="sq-date-input sq-date-unit"
                aria-label="Repeat unit"
                value={repeater.unit}
                onChange={(event) => {
                  const unit = event.currentTarget.value

                  if (isUnit(unit)) {
                    setRepeater({ ...repeater, unit })
                  }
                }}
              >
                {repeatUnits.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
              <IconChevronDown size={18} stroke={2} aria-hidden />
            </span>
            <Remove
              label="Remove repeater"
              onClick={() => {
                setRepeater(null)
              }}
            />
          </div>
        )}
        <p className="sq-date-submit">
          <button type="button" className="sq-date-button" onClick={submit}>
            Submit
          </button>
        </p>
      </div>
    </div>,
    dom,
  )
}
