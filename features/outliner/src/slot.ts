import { Schema } from "effect"
import type { Block, Command } from "@seqno/domain"
import type { EditorEdit } from "@seqno/rpc"

export const EditorIntent = Schema.TaggedUnion({
  Split: { at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) },
  MergeWithPrevious: {},
  Indent: {},
  Outdent: {},
  FocusPrevious: {},
  FocusNext: {},
  Exit: {},
  SelectUp: {},
  SelectDown: {},
  MoveUp: {},
  MoveDown: {},
  Collapse: {},
  Expand: {},
  NewBlock: { below: Schema.Boolean },
})

export type EditorIntent = typeof EditorIntent.Type

export interface EditorSlotProps {
  readonly block: Block
  readonly caret: number
  readonly dispatch: (command: Command) => void
  readonly dispatchAll: (commands: readonly Command[], edit?: EditorEdit) => Promise<boolean>
  readonly onIntent: (intent: EditorIntent) => void
}
