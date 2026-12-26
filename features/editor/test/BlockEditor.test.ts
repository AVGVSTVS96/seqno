import { EditorView } from "@codemirror/view"
import { afterEach, assert, describe, it } from "@effect/vitest"
import { Effect, Stream } from "effect"
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import type { Root } from "react-dom/client"
import { BlockEditor, createHandoff } from "@seqno/editor"
import { blockOf, page, press, typeKeys } from "./mount.ts"

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => {
      root.unmount()
    })
  }

  document.body.replaceChildren()
})

const render = (text: string) => {
  const actions: string[] = []
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)

  const draw = () => {
    root.render(
      createElement(BlockEditor, {
        block: blockOf(text),
        cursor: { _tag: "End" },
        updates: Stream.never,
        handoff: createHandoff(),
        host: {
          dispatch: () => {},
          dispatchAll: async () => await Promise.resolve(true),
          act: (action) => {
            actions.push(action._tag)
          },
          searchPages: () => Effect.succeed([page("Garden Plan")]),
          searchBlocks: () => Effect.succeed([]),
          saveAssets: async () => await Promise.resolve([]),
        },
      }),
    )
  }

  act(draw)
  act(draw)
  const dom = container.querySelector(".cm-editor")
  const view = dom instanceof HTMLElement ? EditorView.findFromDOM(dom) : null

  if (view === null) {
    throw new Error("no editor mounted")
  }

  return { container, root, view, actions }
}

const options = () =>
  [...document.querySelectorAll("[role=listbox] [role=option]")].map((option) => [
    option.textContent,
    option.getAttribute("aria-selected"),
  ])

const pressFocused = (key: string, shiftKey = false) => {
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
    )
  })
}

const addTime = () => document.querySelector<HTMLButtonElement>("[role=dialog] .sq-date-add")

const focusedDate = () => [
  document.querySelector("[role=grid]")?.getAttribute("aria-label"),
  document.activeElement?.textContent,
  document.activeElement?.getAttribute("aria-selected"),
]

describe(BlockEditor, () => {
  it("keeps the chosen date focused across month, week and year boundaries", () => {
    const { view, actions } = render("water\nSCHEDULED: <2024-01-31 Wed 08:30 ++2w>")
    act(() => {
      typeKeys(view, " /scheduled")
      press(view, "Enter")
    })

    assert.deepStrictEqual(focusedDate(), ["January 2024", "31", "true"])
    pressFocused("PageDown")
    assert.deepStrictEqual(focusedDate(), ["February 2024", "29", "true"])
    pressFocused("ArrowRight")
    assert.deepStrictEqual(focusedDate(), ["March 2024", "1", "true"])
    pressFocused("Home")
    assert.deepStrictEqual(focusedDate(), ["February 2024", "25", "true"])
    pressFocused("End")
    assert.deepStrictEqual(focusedDate(), ["March 2024", "2", "true"])
    pressFocused("ArrowUp")
    pressFocused("ArrowLeft")
    pressFocused("ArrowDown")
    pressFocused("PageUp", true)
    assert.deepStrictEqual(focusedDate(), ["March 2023", "1", "true"])
    pressFocused("Enter")
    assert.strictEqual(view.state.doc.toString(), "water\nSCHEDULED: <2023-03-01 Wed 08:30 ++2w> ")
    assert.isNull(document.querySelector("[role=dialog]"))
    assert.deepStrictEqual(actions, ["Exit"])
  })

  it("cancels the calendar without changing the deadline or leaving the editor", () => {
    const { view, actions } = render("water\nDEADLINE: <2024-01-31 Wed>")
    act(() => {
      typeKeys(view, " /deadline")
      press(view, "Enter")
    })
    pressFocused("PageDown")
    pressFocused("Escape")
    assert.strictEqual(document.activeElement, view.contentDOM)
    assert.strictEqual(view.state.doc.toString(), "water\nDEADLINE: <2024-01-31 Wed> ")
    assert.isNull(document.querySelector("[role=dialog]"))
    assert.deepStrictEqual(actions, [])
  })

  it("keeps keyboard focus in the calendar when the time controls change", () => {
    const { view } = render("water")
    act(() => {
      typeKeys(view, " /scheduled")
      press(view, "Enter")
    })

    act(() => {
      addTime()?.focus()
      addTime()?.click()
    })
    assert.strictEqual(document.activeElement?.getAttribute("aria-label"), "Time")
    act(() => {
      const remove = document.querySelector<HTMLButtonElement>('[aria-label="Remove time"]')
      remove?.focus()
      remove?.click()
    })
    assert.strictEqual(document.activeElement, addTime())
    pressFocused("Escape")
    assert.strictEqual(document.activeElement, view.contentDOM)
  })

  it("mounts one focused editor on the block and removes it on unmount", () => {
    const { container, root } = render("edit **me**")
    const content = container.querySelector(".cm-content")
    assert.strictEqual(container.querySelectorAll(".cm-editor").length, 1)
    assert.strictEqual(content?.textContent, "edit **me**")
    assert.strictEqual(document.activeElement, content)
    assert.deepStrictEqual(
      ["spellcheck", "autocorrect", "autocapitalize"].map((name) => content?.getAttribute(name)),
      ["true", "on", "sentences"],
    )
    act(() => {
      root.unmount()
    })
    roots.splice(0)
    assert.strictEqual(container.innerHTML, "")
  })

  it("draws the slash menu as a listbox with Logseq's group headings", () => {
    const { view } = render("")
    act(() => {
      typeKeys(view, "/")
    })
    const listbox = document.querySelector("[role=listbox]")
    const groups = [...document.querySelectorAll("[role=listbox] [role=group]")]
    assert.strictEqual(listbox?.getAttribute("aria-label"), "Commands")
    assert.deepStrictEqual(
      groups.slice(0, 3).map((group) => group.firstElementChild?.textContent),
      ["BASIC", "FORMAT", "Heading"],
    )
    assert.deepStrictEqual(options().slice(0, 2), [
      ["Page reference", "true"],
      ["Page embed", "false"],
    ])
  })

  it("marks the matched letters and follows the pointer", async () => {
    const { view } = render("")
    act(() => {
      typeKeys(view, "[[gar")
    })
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20)
      })
    })
    assert.deepStrictEqual(options(), [
      ["Garden Plan", "true"],
      ["New page gar", "false"],
    ])
    assert.deepStrictEqual(
      [...document.querySelectorAll("[role=option] mark")].map((mark) => mark.textContent),
      ["Gar"],
    )
    const second = document.querySelectorAll("[role=option]")[1]
    await act(() =>
      second?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 5 })),
    )
    assert.deepStrictEqual(options()[1], ["New page gar", "true"])
    await act(() => second?.dispatchEvent(new MouseEvent("click", { bubbles: true })))
    assert.deepStrictEqual([view.state.doc.toString(), options()], ["[[gar]]", []])
  })
})
