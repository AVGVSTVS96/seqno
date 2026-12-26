import { useState } from "react"
import { Shot } from "./Media.tsx"
import { vars } from "./vars.ts"

const looks = [
  { name: "theme-seqno", title: "seqno" },
  { name: "theme-mocha", title: "Catppuccin" },
  { name: "theme-atlas", title: "Atlas" },
  { name: "theme-dev", title: "Dev" },
  { name: "theme-laurel", title: "Laurel" },
] as const

const narrow = 7
const even = 100 / looks.length

const edges = (open: number | null) => {
  const widths = looks.map((_, i) =>
    open === null ? even : i === open ? 100 - narrow * (looks.length - 1) : narrow,
  )

  return looks.map((_, i) => widths.slice(0, i).reduce((sum, width) => sum + width, 0))
}

export function Themes() {
  const [open, setOpen] = useState<number | null>(null)
  const from = edges(open)

  const pick = (event: { clientX: number; currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * 100
    setOpen(from.findLastIndex((edge) => edge <= x))
  }

  return (
    <div
      className="themes"
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          setOpen(null)
        }
      }}
    >
      <div
        className="slices"
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") {
            pick(event)
          }
        }}
        onPointerUp={pick}
      >
        {looks.map(({ name, title }, i) => (
          <div
            className="slice"
            key={name}
            data-open={open === null ? undefined : open === i}
            style={vars({ "--from": from[i] ?? 0, "--to": from[i + 1] ?? 100 })}
          >
            <div className="look">
              <Shot
                name={name}
                alt={`A page about a cold frame in ${title === "seqno" ? "seqno’s own look" : title}`}
                width={1080}
                height={675}
                sizes="(min-width: 900px) 64vw, 180vw"
              />
            </div>
          </div>
        ))}
      </div>
      <ul className="looks">
        {looks.map(({ name, title }, i) => (
          <li key={name}>
            <button
              type="button"
              aria-pressed={open === i}
              onClick={() => {
                setOpen(open === i ? null : i)
              }}
            >
              {title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
