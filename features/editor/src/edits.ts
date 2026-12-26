import { Annotation, EditorSelection } from "@codemirror/state"
import type { SelectionRange, Transaction } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import type { BlockId, Command } from "@seqno/domain"
import { CursorPlacement } from "./host.ts"

export const fromGraph = Annotation.define<true>()

export const editTextCommands = (blockId: BlockId, transaction: Transaction): Command[] => {
  const edits: Command[] = []
  transaction.changes.iterChanges((fromA, toA, fromB, toB) => {
    edits.unshift({
      _tag: "EditText",
      blockId,
      from: fromA,
      to: toA,
      insert: transaction.newDoc.sliceString(fromB, toB),
    })
  })

  return edits
}

export interface TextChange {
  readonly from: number
  readonly to: number
  readonly insert: string
}

export const minimalChange = (current: string, next: string): TextChange => {
  const shorter = Math.min(current.length, next.length)
  let prefix = 0

  while (prefix < shorter && current.codePointAt(prefix) === next.codePointAt(prefix)) {
    prefix++
  }

  let suffix = 0

  while (
    suffix < shorter - prefix &&
    current.codePointAt(current.length - 1 - suffix) === next.codePointAt(next.length - 1 - suffix)
  ) {
    suffix++
  }

  return {
    from: prefix,
    to: current.length - suffix,
    insert: next.slice(prefix, next.length - suffix),
  }
}

export const placeCursor = (view: EditorView, placement: CursorPlacement): SelectionRange => {
  const length = view.state.doc.length

  return CursorPlacement.match(placement, {
    Start: () => EditorSelection.cursor(0),
    End: () => EditorSelection.cursor(length),
    Offset: ({ offset }) => EditorSelection.cursor(Math.min(offset, length)),
    FirstLine: ({ column }) => {
      const end = view.moveToLineBoundary(EditorSelection.cursor(0), true, true).head

      return EditorSelection.cursor(Math.min(column, end))
    },
    LastLine: ({ column }) => {
      const start = view.moveToLineBoundary(EditorSelection.cursor(length), false, true).head

      return EditorSelection.cursor(Math.min(start + column, length))
    },
  })
}
