import { logseq } from "@seqno/dom"
import { Prec, StateEffect } from "@codemirror/state"
import type { EditorState, Transaction, TransactionSpec } from "@codemirror/state"
import { EditorView, keymap, showTooltip, ViewPlugin } from "@codemirror/view"
import type { Rect, TooltipView } from "@codemirror/view"
import { Effect, Fiber } from "effect"
import { blockRefId } from "@seqno/domain"
import type { BlockId } from "@seqno/domain"
import { pickAssets } from "./assets.ts"
import type { SlashCommand } from "./commands.ts"
import { datePicker, datePickerField, openDatePicker } from "./planning.ts"
import type { DatePickerFrame, DatePickerHost } from "./planning.ts"
import { minimalChange } from "./edits.ts"
import type { EditorHost, LinkTarget } from "./host.ts"
import {
  acceptOnArrival,
  blockChoices,
  Choice,
  choose,
  needsSearch,
  openPopup,
  pageChoices,
  popupField,
  showResults,
  triggers,
} from "./popup.ts"
import type { Popup } from "./popup.ts"

export interface PopupFrame {
  readonly popup: Popup
  readonly dom: HTMLElement
  readonly view: EditorView
}

export interface PopupStore {
  readonly frame: () => PopupFrame | null
  readonly picker: () => DatePickerFrame | null
  readonly subscribe: (listener: () => void) => () => void
}

interface PopupHost extends PopupStore {
  readonly attach: (dom: HTMLElement | null) => void
  readonly pickerHost: DatePickerHost
  readonly sync: (view: EditorView) => void
}

export const createPopupStore = (): PopupStore & PopupHost => {
  let frame: PopupFrame | null = null
  let picker: DatePickerFrame | null = null
  let dom: HTMLElement | null = null
  let pickerDom: HTMLElement | null = null
  const listeners = new Set<() => void>()

  return {
    frame: () => frame,
    picker: () => picker,
    subscribe: (listener) => {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    attach: (element) => {
      dom = element
    },
    pickerHost: {
      attach: (element) => {
        pickerDom = element
      },
    },
    sync: (view) => {
      const popup = view.state.field(popupField)
      const kind = view.state.field(datePickerField)

      const next =
        popup === null || dom === null
          ? null
          : frame?.popup === popup && frame.dom === dom
            ? frame
            : { popup, dom, view }

      const nextPicker =
        kind === null || pickerDom === null
          ? null
          : picker?.kind === kind && picker.dom === pickerDom
            ? picker
            : { kind, dom: pickerDom, view }

      if (next === frame && nextPicker === picker) {
        return
      }

      frame = next
      picker = nextPicker

      for (const listener of listeners) {
        listener()
      }
    },
  }
}

const lineBox = (view: EditorView, pos: number): Rect => {
  const glyph = view.coordsAtPos(pos, -1) ?? view.coordsAtPos(pos, 1)
  const pixels = /^([\d.]+)px$/u.exec(getComputedStyle(view.contentDOM).lineHeight)?.[1]
  const height = pixels === undefined ? view.defaultLineHeight : Number(pixels)
  const blockTop = view.documentTop + view.lineBlockAt(pos).top
  const row = glyph === null ? 0 : Math.floor(((glyph.top + glyph.bottom) / 2 - blockTop) / height)
  const top = blockTop + row * height
  const left = glyph?.left ?? view.contentDOM.getBoundingClientRect().left

  return { left, right: left, top, bottom: top + height }
}

const popupGap = 3
const popupEdge = 8

const popupTooltip = (store: PopupHost) => {
  const create = (view: EditorView): TooltipView => {
    const dom = document.createElement("div")
    dom.className = logseq("sq-popup-host").className
    store.attach(dom)
    let anchor: Rect | null = null

    return {
      dom,
      offset: { x: -20, y: popupGap },
      getCoords: (pos) => {
        anchor = lineBox(view, pos)

        return anchor
      },
      positioned: (space) => {
        if (anchor === null) {
          return
        }

        const below = space.bottom - anchor.bottom - popupGap - popupEdge
        const above = anchor.top - space.top - popupGap - popupEdge
        dom.style.setProperty("--popup-room", `${Math.max(below, above)}px`)
      },
      destroy: () => {
        store.attach(null)
      },
    }
  }

  return showTooltip.compute([popupField], (state) => {
    const popup = state.field(popupField)

    return popup === null ? null : { pos: popup.from, create }
  })
}

const choicesFor = ({ kind, query }: Popup, blockId: BlockId, host: EditorHost) => {
  const blocks = () =>
    Effect.map(host.searchBlocks(query), (hits) => blockChoices(hits, query, blockId))

  if (kind === "Block") {
    return blocks()
  }

  const pages = Effect.map(host.searchPages(query), (found) => pageChoices(found, query))

  return kind === "Page"
    ? Effect.zipWith(blocks(), pages, (hits, ranked) => [...ranked, ...hits], { concurrent: true })
    : pages
}

const searchPlugin = (blockId: BlockId, host: EditorHost) =>
  ViewPlugin.define((view) => {
    let running: Fiber.Fiber<void> | null = null
    let wanted: Popup | null = null

    const stop = () => {
      if (running !== null) {
        Effect.runFork(Fiber.interrupt(running))
      }

      running = null
    }

    const start = (popup: Popup) => {
      stop()
      wanted = popup
      const { kind, from, query } = popup
      running = Effect.runFork(
        Effect.yieldNow.pipe(
          Effect.andThen(choicesFor(popup, blockId, host)),
          Effect.flatMap((choices) =>
            Effect.sync(() => {
              view.dispatch({ effects: showResults.of({ kind, from, query, choices }) })
              const shown = view.state.field(popupField)

              if (shown?.accepting === true && shown.searched === shown.query) {
                accept(view, shown.active)
              }
            }),
          ),
        ),
      )
    }

    return {
      update: (update) => {
        const popup = update.state.field(popupField)

        const same =
          wanted !== null &&
          popup !== null &&
          wanted.kind === popup.kind &&
          wanted.from === popup.from &&
          wanted.query === popup.query

        if (popup !== null && needsSearch(popup) && popup.searched !== popup.query && !same) {
          start(popup)
        } else if (popup === null || !needsSearch(popup)) {
          stop()
          wanted = null
        }
      },
      destroy: stop,
    }
  })

const step = (state: EditorState, spec: TransactionSpec): Transaction => state.update(spec)

const refText = (popup: Popup, value: string) =>
  popup.kind === "Tag" && /\s/u.test(value) ? `[[${value}]]` : value

const closing: Readonly<Record<Popup["kind"], string>> = {
  Page: "]]",
  Block: "))",
  Tag: "",
  Slash: "",
}

const insertRef = (view: EditorView, popup: Popup, value: string, kind = popup.kind) => {
  const { state } = view
  const caret = state.selection.main.head
  const close = closing[popup.kind]
  const closed = close !== "" && state.sliceDoc(caret, caret + close.length) === close
  const replace = kind !== popup.kind
  const from = replace ? popup.from - triggers[popup.kind].length : popup.from
  const to = replace && closed ? caret + close.length : caret

  const insert = replace
    ? triggers[kind] + value + closing[kind]
    : refText(popup, value) + (closed ? "" : close)

  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length + (closed && !replace ? close.length : 0) },
    userEvent: "input.complete",
    scrollIntoView: true,
  })
}

const runCommand = (view: EditorView, popup: Popup, command: SlashCommand, now: Date) => {
  const slash = popup.from - triggers.Slash.length

  const removed = step(view.state, {
    changes: { from: slash, to: view.state.selection.main.head },
    selection: { anchor: slash },
    userEvent: "input.complete",
  })

  const text = removed.newDoc.toString()
  const applied = command.apply({ text, from: slash, to: slash }, now)
  const { draft } = applied

  const changed = step(removed.state, {
    changes: minimalChange(text, draft.text),
    selection: { anchor: draft.from, head: draft.to },
    effects: [
      ...(applied.open === undefined
        ? []
        : [openPopup.of({ kind: applied.open, from: draft.from })]),
      ...(applied.pick === undefined ? [] : [openDatePicker.of(applied.pick)]),
      ...(applied.notice === undefined ? [] : [notice.of(applied.notice)]),
      ...(applied.upload === true ? [upload.of(null)] : []),
    ],
    userEvent: "input.complete",
    scrollIntoView: true,
  })

  view.dispatch([removed, changed])
  applied.after?.()
}

const notice = StateEffect.define<string>()

const upload = StateEffect.define()

const notices = (host: EditorHost) =>
  EditorView.updateListener.of((update) => {
    for (const transaction of update.transactions) {
      for (const effect of transaction.effects) {
        if (effect.is(notice)) {
          host.act({ _tag: "Notify", message: effect.value })
        }

        if (effect.is(upload)) {
          pickAssets(update.view, host)
        }
      }
    }
  })

export const accept = (view: EditorView, index: number, now = new Date()): boolean => {
  const popup = view.state.field(popupField)
  const choice = popup?.choices[index]

  if (popup === null || choice === undefined) {
    return false
  }

  Choice.$match(choice, {
    Journal: ({ title }) => {
      insertRef(view, popup, title)
    },
    Page: ({ title }) => {
      insertRef(view, popup, title)
    },
    NewPage: ({ title }) => {
      insertRef(view, popup, title)
    },
    Block: ({ hit }) => {
      insertRef(view, popup, blockRefId(hit.block), "Block")
    },
    Command: ({ command }) => {
      runCommand(view, popup, command, now)
    },
  })

  return true
}

export const pick = (view: EditorView, index: number) => {
  view.dispatch({ effects: choose.of({ index, pointer: true }) })
}

const move = (delta: number) => (view: EditorView) => {
  const popup = view.state.field(popupField)

  if (popup === null || popup.choices.length === 0) {
    return false
  }

  view.dispatch({ effects: choose.of({ index: popup.active + delta, pointer: false }) })

  return true
}

const acceptActive = (view: EditorView) => {
  const popup = view.state.field(popupField)

  if (popup === null) {
    return false
  }

  if (popup.searched === popup.query) {
    return accept(view, popup.active)
  }

  view.dispatch({ effects: acceptOnArrival.of(null) })

  return true
}

const targetOf = (choice: Choice): LinkTarget | null =>
  Choice.$match(choice, {
    Journal: ({ title }): LinkTarget => ({ _tag: "Page", name: title }),
    Page: ({ title }): LinkTarget => ({ _tag: "Page", name: title }),
    NewPage: () => null,
    Block: ({ hit }): LinkTarget => ({ _tag: "Block", uuid: hit.block.id }),
    Command: () => null,
  })

const openActive = (host: EditorHost) => (view: EditorView) => {
  const popup = view.state.field(popupField)

  if (popup === null) {
    return false
  }

  const choice = popup.choices[popup.active]
  const target = choice === undefined ? null : targetOf(choice)

  if (target !== null) {
    host.act({ _tag: "Open", target, sidebar: true })
  }

  return true
}

export const completion = (blockId: BlockId, host: EditorHost, store: PopupHost) => [
  popupField,
  popupTooltip(store),
  datePicker(store.pickerHost),
  notices(host),
  searchPlugin(blockId, host),
  EditorView.updateListener.of((update) => {
    store.sync(update.view)
  }),
  Prec.highest(
    keymap.of([
      { key: "ArrowDown", run: move(1) },
      { key: "Ctrl-n", run: move(1) },
      { mac: "Mod-n", run: move(1) },
      { key: "ArrowUp", run: move(-1) },
      { key: "Ctrl-p", run: move(-1) },
      { mac: "Mod-p", run: move(-1) },
      { key: "Enter", run: acceptActive },
      { key: "Mod-Enter", run: acceptActive },
      { key: "Shift-Enter", run: openActive(host) },
    ]),
  ),
]
