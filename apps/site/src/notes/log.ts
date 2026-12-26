export interface Block {
  readonly id: number
  readonly text: string
  readonly depth: number
  readonly folded: boolean
}

export type Blocks = readonly Block[]

interface Edit {
  readonly what: string
  readonly blocks: Blocks
  readonly typing?: number
}

interface Notes {
  readonly log: readonly Edit[]
  readonly at: number
}

const DEEPEST = 4

const written = [
  [0, "Everything here is a block. Click one and type."],
  [1, "Enter starts the next one."],
  [1, "Tab tucks a block under the one above it, and Shift Tab brings it back out."],
  [0, "Fold away what you’re done with."],
  [1, "It’s all still in here, waiting."],
  [0, "Drag a bullet and its whole branch comes along."],
  [1, "This one would come too."],
] as const

const quote = (text: string) => {
  const short = text.length > 34 ? `${text.slice(0, 33).replace(/[\s.,]+\S*$/u, "")}…` : text

  return short === "" ? "an empty block" : `“${short}”`
}

const start = (): readonly Edit[] => {
  const all = written.map(([depth, text], id) => ({ id, text, depth, folded: false }))

  const edits: Edit[] = all.map((block, i) => ({
    what: `Wrote ${quote(block.text)}`,
    blocks: all.slice(0, i + 1),
  }))

  return [
    ...edits,
    {
      what: `Folded ${quote(written[3][1])}`,
      blocks: all.map((block) => (block.id === 3 ? { ...block, folded: true } : block)),
    },
  ]
}

const log = start()
const initial: Notes = { log, at: log.length }
let current = initial
let nextId = written.length
const undos: Blocks[] = []
const listeners = new Set<() => void>()

const set = (next: Notes) => {
  current = next

  for (const listener of listeners) {
    listener()
  }
}

const branchEnd = (blocks: Blocks, from: number) => {
  const depth = blocks[from]?.depth ?? 0
  const next = blocks.findIndex((block, i) => i > from && block.depth <= depth)

  return next === -1 ? blocks.length : next
}

export const visible = (blocks: Blocks) => {
  let hiddenBelow = Number.POSITIVE_INFINITY

  return blocks.filter((block) => {
    if (block.depth > hiddenBelow) {
      return false
    }

    hiddenBelow = block.folded ? block.depth : Number.POSITIVE_INFINITY

    return true
  })
}

export const hasChildren = (blocks: Blocks, id: number) => {
  const i = blocks.findIndex((block) => block.id === id)

  return (blocks[i + 1]?.depth ?? 0) > (blocks[i]?.depth ?? 0)
}

export const branch = (blocks: Blocks, id: number) => {
  const i = blocks.findIndex((block) => block.id === id)

  return blocks.slice(i, branchEnd(blocks, i))
}

const latest = () => current.log.at(-1)?.blocks ?? []

const record = (what: string, blocks: Blocks, typing?: number) => {
  const kept = tidy(blocks)
  const last = current.log.at(-1)
  const joined = typing !== undefined && last?.typing === typing

  if (!joined) {
    undos.push(latest())
  }

  const edits = joined ? current.log.slice(0, -1) : current.log
  const next = [...edits, { what, blocks: kept, ...(typing !== undefined && { typing }) }]
  set({ log: next, at: next.length })
}

const tidy = (blocks: Blocks) => {
  let ceiling = 0

  return blocks.map((block) => {
    const depth = Math.min(block.depth, ceiling)
    ceiling = depth + 1

    return depth === block.depth ? block : { ...block, depth }
  })
}

const find = (id: number) => {
  const blocks = latest()
  const i = blocks.findIndex((block) => block.id === id)

  return { blocks, i, block: blocks[i] }
}

export const notes = {
  get: () => current,
  initial: () => initial,
  subscribe: (listener: () => void) => {
    listeners.add(listener)

    return () => void listeners.delete(listener)
  },

  seek: (at: number) => {
    const clamped = Math.min(current.log.length, Math.max(0, at))

    if (clamped !== current.at) {
      set({ ...current, at: clamped })
    }
  },

  undo: () => {
    const blocks = undos.pop()

    if (blocks) {
      const next = [...current.log, { what: "Undid an edit", blocks }]
      set({ log: next, at: next.length })
    }
  },

  write: (id: number, text: string) => {
    const { blocks, block } = find(id)

    if (block && block.text !== text) {
      record(
        `Typed ${quote(text)}`,
        blocks.map((b) => (b.id === id ? { ...b, text } : b)),
        id,
      )
    }
  },

  split: (id: number, caret: number) => {
    const { blocks, i, block } = find(id)

    if (!block) {
      return id
    }

    const child = !block.folded && (blocks[i + 1]?.depth ?? 0) > block.depth
    const at = block.folded ? branchEnd(blocks, i) : i + 1

    const fresh = {
      id: nextId++,
      text: block.text.slice(caret).trimStart(),
      depth: child ? block.depth + 1 : block.depth,
      folded: false,
    }

    record("Started a new block", [
      ...blocks.slice(0, i),
      { ...block, text: block.text.slice(0, caret) },
      ...blocks.slice(i + 1, at),
      fresh,
      ...blocks.slice(at),
    ])

    return fresh.id
  },

  nest: (id: number, by: 1 | -1) => {
    const { blocks, i, block } = find(id)
    const above = blocks[i - 1]
    const end = branchEnd(blocks, i)

    if (!block || !above) {
      return
    }

    const depth = block.depth + by
    const deepest = Math.max(...blocks.slice(i, end).map((b) => b.depth)) + by

    if (depth < 0 || depth > above.depth + 1 || deepest > DEEPEST) {
      return
    }

    const parent = blocks.findLastIndex((b, j) => j < i && b.depth === depth - 1)

    record(
      `${by === 1 ? "Tucked in" : "Moved out"} ${quote(block.text)}`,
      blocks.map((b, j) => {
        if (j >= i && j < end) {
          return { ...b, depth: b.depth + by }
        }

        return j === parent && b.folded ? { ...b, folded: false } : b
      }),
    )
  },

  fold: (id: number) => {
    const { blocks, block } = find(id)

    if (block) {
      record(
        `${block.folded ? "Opened" : "Folded"} ${quote(block.text)}`,
        blocks.map((b) => (b.id === id ? { ...b, folded: !b.folded } : b)),
      )
    }
  },

  move: (id: number, before: number | null, depth: number) => {
    const { blocks, i, block } = find(id)

    if (!block) {
      return
    }

    const moving = branch(blocks, id)
    const rest = blocks.filter((b) => !moving.includes(b))
    const found = rest.findIndex((b) => b.id === before)
    const at = found === -1 ? rest.length : found

    if (at === i && depth === block.depth) {
      return
    }

    const shifted = moving.map((b) => ({
      ...b,
      depth: Math.min(DEEPEST, b.depth - block.depth + depth),
    }))

    record(`Moved ${quote(block.text)}`, [...rest.slice(0, at), ...shifted, ...rest.slice(at)])
  },

  join: (id: number) => {
    const { blocks, i, block } = find(id)
    const shown = visible(blocks)
    const above = shown[shown.findIndex((b) => b.id === id) - 1]

    if (!block || !above || block.folded || (above.folded && block.text !== "")) {
      return null
    }

    record(
      block.text === "" ? "Deleted an empty block" : `Joined ${quote(block.text)}`,
      blocks
        .filter((_, j) => j !== i)
        .map((b) => (b.id === above.id ? { ...b, text: b.text + block.text } : b)),
    )

    return { id: above.id, caret: above.text.length }
  },
}
