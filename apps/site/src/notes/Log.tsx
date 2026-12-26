import { animate, inView } from "motion"
import { useSyncExternalStore } from "react"
import { GRID, colorsOf, createSchool, run } from "../hero/school.ts"
import type { Slot } from "../hero/school.ts"
import { reduced } from "../reveal.ts"
import { vars } from "../vars.ts"
import { notes, visible } from "./log.ts"

const zoom = 1.5
const cell = GRID * zoom

const snap = (px: number) => Math.round((px - GRID / 2) / GRID) * GRID + GRID / 2

function slots(section: HTMLElement): ReadonlyArray<Slot | null> {
  const stage = section.querySelector(".stage")?.getBoundingClientRect()
  const base = section.getBoundingClientRect()
  const { log, at } = notes.get()
  const shown = visible(log[at - 1]?.blocks ?? [])
  const ids = new Set(log.flatMap((edit) => edit.blocks.map((block) => block.id)))

  if (!stage) {
    return []
  }

  const x = snap(stage.left - base.left + cell / 2)
  const y = snap(stage.top - base.top + cell / 2)
  const room = stage.width / cell - 2
  const index = new Map([...ids].map((id, i) => [id, i]))

  const all = log[at - 1]?.blocks ?? []

  const holderOf = (id: number) => {
    const i = all.findIndex((block) => block.id === id)

    return all.slice(0, Math.max(0, i)).findLast((block) => shown.includes(block))
  }

  return [...ids].map((id) => {
    const holder = shown.find((block) => block.id === id) ?? holderOf(id)
    const row = holder ? shown.indexOf(holder) : -1
    const block = shown[row]

    if (!block) {
      return null
    }

    const above = shown.findLast((other, j) => j < row && other.depth < block.depth)
    const wanted = 1.5 + block.text.length / 6

    return {
      x: (x + block.depth * cell) / zoom,
      y: (y + row * cell) / zoom,
      row,
      depth: block.depth,
      parent: above && block.id === id ? (index.get(above.id) ?? -1) : -1,
      bar: block.id === id ? Math.max(1, Math.min(room - block.depth, wanted)) * GRID : 0,
      tone: row === shown.length - 1 && at < log.length ? "ink" : "bullet",
    }
  })
}

function start(section: HTMLElement | null) {
  const canvas = section?.querySelector("canvas")

  if (!section || !canvas) {
    return
  }

  const still = reduced()

  const school = createSchool(canvas, {
    zoom,
    calm: 0.4,
    home: 640,
    bounds: () => {
      const stage = section.querySelector(".stage")?.getBoundingClientRect()
      const base = section.getBoundingClientRect()
      const { log, at } = notes.get()
      const rows = visible(log[at - 1]?.blocks ?? []).length * cell

      return {
        x: ((stage?.left ?? 0) - base.left) / zoom,
        y: ((stage?.top ?? 0) - base.top + rows) / zoom,
        w: (stage?.width ?? 0) / zoom,
        h: Math.max(cell * 4, (stage?.height ?? 0) + cell * 4 - rows) / zoom,
      }
    },
  })

  const swim = run(canvas, section, school, {
    still,
    colors: () => colorsOf(section),
    build: (first) => {
      school.measure()
      school.arrange(slots(section))

      if (!first) {
        school.rest()
      }
    },
  })

  const unsubscribe = notes.subscribe(() => {
    school.arrange(slots(section))
    swim.wake()
  })

  let replay: { stop: () => void } | null = null
  let stopWatching: (() => void) | null = null

  if (!still && section.getBoundingClientRect().top > innerHeight) {
    notes.seek(0)
    stopWatching = inView(
      section.querySelector(".stage") ?? section,
      () => {
        stopWatching?.()
        const end = notes.get().log.length
        replay = animate(0, end, {
          duration: Math.min(3.2, 0.24 * end),
          ease: "linear",
          onUpdate: (value) => {
            notes.seek(Math.ceil(value))
          },
        })
      },
      { amount: 0.6 },
    )
  }

  const hush = () => {
    replay?.stop()
  }

  section.addEventListener("pointerdown", hush)

  return () => {
    hush()
    stopWatching?.()
    unsubscribe()
    swim.stop()
    section.removeEventListener("pointerdown", hush)
  }
}

export function Log() {
  const { log, at } = useSyncExternalStore(notes.subscribe, notes.get, notes.initial)
  const digits = String(at).padStart(4, "0").split("")

  return (
    <section className="log flip field" id="log" aria-labelledby="log-title" ref={start}>
      <canvas aria-hidden="true" />
      <div className="wrap">
        <div className="log-top">
          <h2 className="h" id="log-title">
            Every edit gets a number.
          </h2>
          <div className="stage" aria-hidden="true" />
        </div>
        <p className="count grain" aria-hidden="true">
          {digits.map((digit, i) => (
            <span key={digits.length - i}>{digit}</span>
          ))}
        </p>
        <div className="scrub">
          <input
            type="range"
            min={0}
            max={log.length}
            value={at}
            aria-label="Go through the outline's edits"
            aria-valuetext={`Edit ${at} of ${log.length}: ${log[at - 1]?.what ?? "an empty page"}`}
            style={vars({ "--at": log.length ? at / log.length : 0 })}
            onChange={(event) => {
              notes.seek(Number(event.currentTarget.value))
            }}
          />
          <output>{log[at - 1]?.what ?? "An empty page"}</output>
        </div>
        <div className="log-words">
          <p>
            These are the edits to the outline above, yours included. seqno keeps every edit in a
            log on your device and builds your pages from it. That’s the name: seqno, short for
            sequence number.
          </p>
          <p>
            There’s no seqno server. Open a folder of Logseq markdown and the log is a set of small
            files beside it, built so edits from two devices merge without conflicts.
          </p>
        </div>
      </div>
    </section>
  )
}
