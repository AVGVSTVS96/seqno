import { useState, useSyncExternalStore } from "react"
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react"
import { flushSync } from "react-dom"
import { reduced } from "../reveal.ts"
import { vars } from "../vars.ts"
import { branch, hasChildren, notes, visible } from "./log.ts"
import type { Block } from "./log.ts"

const rowsIn = (list: Element) => [...list.querySelectorAll<HTMLElement>(".block")]
const idOf = (row: HTMLElement) => Number(row.dataset.id)

export function change<A>(list: Element, edit: () => A) {
  const before = new Map(rowsIn(list).map((row) => [idOf(row), row.getBoundingClientRect()]))
  const result = flushSync(edit)

  if (reduced()) {
    return result
  }

  const easing = getComputedStyle(list).getPropertyValue("--spring-base")

  for (const row of rowsIn(list)) {
    const from = before.get(idOf(row))
    const to = row.getBoundingClientRect()

    if (!from) {
      row.animate({ opacity: [0, 1] }, { duration: 240, easing: "ease-out" })
    } else if (from.top !== to.top) {
      row.animate(
        { transform: [`translateY(${from.top - to.top}px)`, "none"] },
        { duration: 440, easing },
      )
    }
  }

  return result
}

function focus(list: Element, id: number, caret: number) {
  const text = list.querySelector<HTMLElement>(`[data-id="${id}"] .words`)
  text?.focus()
  const selection = getSelection()

  if (text && selection) {
    const node = text.firstChild
    selection.collapse(node ?? text, node ? Math.min(caret, node.textContent?.length ?? 0) : 0)
  }
}

const caretIn = (element: HTMLElement) => {
  const selection = getSelection()

  if (!selection || selection.rangeCount === 0) {
    return { start: 0, collapsed: true }
  }

  const range = selection.getRangeAt(0)
  const lead = range.cloneRange()
  lead.selectNodeContents(element)
  lead.setEnd(range.startContainer, range.startOffset)

  return { start: lead.toString().length, collapsed: range.collapsed }
}

function typing(words: HTMLElement, on: boolean) {
  const list = words.closest<HTMLElement>(".outline")

  if (list && on) {
    list.dataset.typing = ""
  } else {
    delete list?.dataset.typing
  }
}

function onKey(event: KeyboardEvent<HTMLElement>, id: number) {
  const words = event.currentTarget
  const list = words.closest<HTMLElement>(".outline")

  if (!list || event.nativeEvent.isComposing) {
    return
  }

  const rows = rowsIn(list)
  const here = rows.findIndex((row) => idOf(row) === id)

  if (event.key === "z" && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
    event.preventDefault()
    change(list, notes.undo)
  } else if (event.key === "Escape") {
    words.blur()
  } else if (event.key === "Enter") {
    event.preventDefault()
    const fresh = change(list, () => notes.split(id, caretIn(words).start))
    list.dataset.typing = ""
    focus(list, fresh, 0)
  } else if (event.key === "Tab" && list.dataset.typing === "") {
    event.preventDefault()
    const caret = caretIn(words).start
    change(list, () => {
      notes.nest(id, event.shiftKey ? -1 : 1)
    })
    focus(list, id, caret)
  } else if (event.key === "Backspace") {
    const { start, collapsed } = caretIn(words)

    if (start > 0 || !collapsed) {
      return
    }

    event.preventDefault()
    const landed = change(list, () => notes.join(id))

    if (landed) {
      focus(list, landed.id, landed.caret)
    }
  } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    const row = rows[here + (event.key === "ArrowUp" ? -1 : 1)]

    if (row) {
      event.preventDefault()
      focus(list, idOf(row), caretIn(words).start)
    }
  }
}

function grab(event: ReactPointerEvent<HTMLElement>, id: number) {
  const handle = event.currentTarget
  const list = handle.closest<HTMLElement>(".outline")
  const mark = list?.querySelector<HTMLElement>(".drop")

  if (!list || !mark || event.button !== 0) {
    return
  }

  event.preventDefault()
  handle.setPointerCapture(event.pointerId)
  const blocks = notes.get().log.at(-1)?.blocks ?? []
  const moving = new Set(branch(blocks, id).map((block) => block.id))
  const rows = rowsIn(list)
  const held = rows.filter((row) => moving.has(idOf(row)))

  for (const gliding of held.flatMap((row) => row.getAnimations())) {
    gliding.finish()
  }

  const others = rows.filter((row) => !moving.has(idOf(row)))
  const shown = visible(blocks)

  const depthOf = (row: HTMLElement | undefined) =>
    shown.find((block) => row !== undefined && block.id === idOf(row))?.depth ?? -1

  const start = { x: event.clientX, y: event.clientY, scroll: scrollY }
  const origin = blocks.find((block) => block.id === id)?.depth ?? 0
  const step = Number(getComputedStyle(list).getPropertyValue("--step").replace("px", ""))
  let target: { before: number | null; depth: number } | null = null

  const onMove = (move: PointerEvent) => {
    const dx = move.clientX - start.x
    const dy = move.clientY - start.y + scrollY - start.scroll

    if (!target && Math.hypot(dx, dy) < 5) {
      return
    }

    list.dataset.dragging = ""

    for (const row of held) {
      row.dataset.held = ""
      row.style.transform = `translate(${dx}px, ${dy}px)`
    }

    const tops = others.map((row) => row.getBoundingClientRect())
    const found = tops.findIndex((box) => move.clientY < box.top + box.height / 2)
    const at = found === -1 ? others.length : found
    const above = others[at - 1]
    const below = others[at]
    const most = depthOf(above) + 1
    const least = Math.max(0, depthOf(below))
    const depth = Math.min(most, Math.max(least, origin + Math.round(dx / step)))
    target = { before: below ? idOf(below) : null, depth }
    const edge = below ? (tops[at]?.top ?? 0) : (tops[at - 1]?.bottom ?? 0)
    mark.style.transform = `translate(${depth * step}px, ${edge - list.getBoundingClientRect().top}px)`
  }

  const onEnd = (end: PointerEvent) => {
    handle.removeEventListener("pointermove", onMove)
    handle.removeEventListener("pointerup", onEnd)
    handle.removeEventListener("pointercancel", onEnd)
    delete list.dataset.dragging

    if (!target) {
      return
    }

    const { before, depth } = target
    const drop = end.type === "pointerup"

    change(list, () => {
      if (drop) {
        notes.move(id, before, depth)
      }
    })

    for (const row of held) {
      delete row.dataset.held
      row.style.transform = ""
    }
  }

  handle.addEventListener("pointermove", onMove)
  handle.addEventListener("pointerup", onEnd)
  handle.addEventListener("pointercancel", onEnd)
}

function Row({ block, parent }: { readonly block: Block; readonly parent: boolean }) {
  const [first] = useState(block.text)

  return (
    <li
      className="block"
      data-id={block.id}
      data-folded={block.folded || undefined}
      style={vars({ "--depth": block.depth })}
    >
      {parent && (
        <button
          className="fold"
          type="button"
          aria-expanded={!block.folded}
          aria-label={block.folded ? "Open block" : "Fold block"}
          onClick={(event) => {
            const list = event.currentTarget.closest(".outline")

            if (list) {
              change(list, () => {
                notes.fold(block.id)
              })
            }
          }}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 3.5h8L6 9z" />
          </svg>
        </button>
      )}
      <span
        className="handle"
        aria-hidden="true"
        onPointerDown={(event) => {
          grab(event, block.id)
        }}
      />
      <span
        className="words"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a textarea can't size itself to its text in every browser
        role="textbox"
        tabIndex={0}
        aria-multiline="false"
        aria-label={`Block, level ${block.depth + 1}`}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck={false}
        ref={(element) => {
          if (element && element.textContent !== block.text) {
            element.textContent = block.text
          }
        }}
        onPointerDown={(event) => {
          typing(event.currentTarget, true)
        }}
        onInput={(event) => {
          const list = event.currentTarget.closest(".outline")
          const text = event.currentTarget.textContent
          const newline = text.indexOf("\n")
          typing(event.currentTarget, true)
          notes.write(block.id, text.replaceAll("\n", " "))

          if (list && newline !== -1) {
            const fresh = change(list, () => notes.split(block.id, newline))
            focus(list, fresh, 0)
          }
        }}
        onBlur={(event) => {
          typing(event.currentTarget, false)
        }}
        onKeyDown={(event) => {
          onKey(event, block.id)
        }}
      >
        {first}
      </span>
    </li>
  )
}

export function Outline() {
  const { log, at } = useSyncExternalStore(notes.subscribe, notes.get, notes.initial)
  const blocks = log[at - 1]?.blocks ?? []

  return (
    <div
      className="outline"
      onPointerDownCapture={(event) => {
        const list = event.currentTarget

        if (at < log.length) {
          change(list, () => {
            notes.seek(log.length)
          })
        }
      }}
    >
      <ul>
        {visible(blocks).map((block) => (
          <Row key={block.id} block={block} parent={hasChildren(blocks, block.id)} />
        ))}
      </ul>
      <span className="drop" aria-hidden="true" />
    </div>
  )
}
