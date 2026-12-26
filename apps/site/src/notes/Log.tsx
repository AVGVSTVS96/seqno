import { animate, inView } from "motion"
import { useSyncExternalStore } from "react"
import { Say } from "../Tile.tsx"
import { reduced } from "../reveal.ts"
import { vars } from "../vars.ts"
import { notes } from "./log.ts"
import { Outline, change } from "./Outline.tsx"
import { Sheet } from "./Sheet.tsx"

const shownEdits = 7

const seek = (from: Element, at: number) => {
  const list = from.closest(".editing")?.querySelector(".outline")

  if (list) {
    change(list, () => {
      notes.seek(at)
    })
  }
}

function replay(panel: HTMLElement | null) {
  if (!panel || reduced() || panel.getBoundingClientRect().top < innerHeight) {
    return
  }

  notes.seek(1)
  let play: { stop: () => void } | null = null

  const unwatch = inView(
    panel,
    () => {
      unwatch()
      const end = notes.get().log.length
      play = animate(1, end, {
        duration: 0.22 * end,
        ease: "linear",
        onUpdate: (value) => {
          seek(panel.querySelector("input") ?? panel, Math.floor(value))
        },
      })
    },
    { amount: 0.45 },
  )

  const hush = () => {
    play?.stop()
  }

  panel.addEventListener("pointerdown", hush)
  panel.addEventListener("keydown", hush)

  return () => {
    unwatch()
    hush()
    panel.removeEventListener("pointerdown", hush)
    panel.removeEventListener("keydown", hush)
  }
}

export function Log() {
  const { log, at } = useSyncExternalStore(notes.subscribe, notes.get, notes.initial)
  const end = Math.min(log.length, Math.max(shownEdits, at + 1))
  const first = Math.max(0, end - shownEdits)
  const digits = String(at).padStart(4, "0").split("")

  return (
    <section className="row" aria-labelledby="editing">
      <div className="tile ink field twelve editing" ref={replay}>
        <div className="editing-words">
          <Say id="editing" lead="Every page is an outline, and every edit gets a number.">
            Go on, change this one. seqno writes each edit to a log on your device and builds the
            page from it. That’s the name: seqno, short for sequence number.
          </Say>
          <div className="counter">
            <p className="count" aria-hidden="true">
              {digits.map((digit, i) => (
                <span key={digits.length - i}>{digit}</span>
              ))}
            </p>
            <input
              type="range"
              min={1}
              max={log.length}
              value={at}
              aria-label="Go through the page’s edits"
              aria-valuetext={`Edit ${at} of ${log.length}: ${log[at - 1]?.what ?? ""}`}
              style={vars({ "--at": (at - 1) / Math.max(1, log.length - 1) })}
              onChange={(event) => {
                seek(event.currentTarget, Number(event.currentTarget.value))
              }}
            />
          </div>
        </div>
        <div className="scene">
          <Sheet title="Scratchpad" chrome className="close-up page">
            <Outline />
          </Sheet>
          <ol className="ledger" start={first + 1}>
            {log.slice(first, end).map(({ what }, i) => {
              const n = first + i + 1

              return (
                <li key={n}>
                  <button
                    type="button"
                    aria-current={n === at || undefined}
                    data-ahead={n > at || undefined}
                    onClick={(event) => {
                      seek(event.currentTarget, n)
                    }}
                  >
                    <b>{n}</b>
                    <span>{what}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      </div>
    </section>
  )
}
