import { expect, test } from "vitest"
import { notes, visible } from "../src/notes/log.ts"

const page = () =>
  visible(notes.get().log.at(-1)?.blocks ?? []).map(
    ({ depth, text }) => `${"  ".repeat(depth)}${text}`,
  )

const last = () => `${notes.get().log.length} ${notes.get().log.at(-1)?.what ?? ""}`

test("editing the outline numbers every edit, and undo is an edit too", () => {
  expect(last()).toBe("8 Folded “Fold away what you’re done with.”")

  const fresh = notes.split(1, 26)
  notes.write(fresh, "Mil")
  notes.write(fresh, "Milk")
  expect(last()).toBe("10 Typed “Milk”")

  notes.nest(fresh, 1)
  expect(page().slice(0, 3)).toEqual([
    "Everything here is a block. Click one and type.",
    "  Enter starts the next one.",
    "    Milk",
  ])

  notes.undo()
  expect(last()).toBe("12 Undid an edit")
  expect(page()[2]).toBe("  Milk")
})

test("moving a block takes its branch along, folded blocks included", () => {
  notes.move(3, 0, 0)
  expect(page().slice(0, 2)).toEqual([
    "Fold away what you’re done with.",
    "Everything here is a block. Click one and type.",
  ])

  notes.fold(3)
  expect(page().slice(0, 2)).toEqual([
    "Fold away what you’re done with.",
    "  It’s all still in here, waiting.",
  ])
})

test("the first block can't be tucked in, and seeking stays inside the log", () => {
  const before = last()
  notes.nest(3, 1)
  expect(last()).toBe(before)

  notes.seek(999)
  expect(notes.get().at).toBe(notes.get().log.length)
})
