import { useState } from "react"
import { Icon } from "./Icon.tsx"
import { Line, Sheet } from "./notes/Sheet.tsx"
import { Say } from "./Tile.tsx"

type Marker = "TODO" | "DOING" | "DONE"

interface Item {
  readonly page: string
  readonly text: string
  readonly marker?: Marker
  readonly tag?: string
}

const start: readonly Item[] = [
  { page: "Cold frame", text: "Hinge the old window", marker: "DOING" },
  { page: "Cold frame", text: "Oil the cedar before it rains", marker: "TODO" },
  { page: "Garden", text: "Picked 1.4 kg of tomatoes", tag: "harvest" },
  { page: "Garden", text: "Plant out the lettuce in bed 2", marker: "TODO" },
  { page: "Reading list", text: "Braiding Sweetgrass", marker: "DOING" },
  { page: "Reading list", text: "The Overstory", marker: "TODO" },
  { page: "Kitchen", text: "Dry the last of the oregano", marker: "TODO" },
  { page: "Kitchen", text: "Bottle the tomato sauce", marker: "DONE" },
]

const questions = [
  {
    ask: "What am I on right now?",
    query: "{{query (task DOING)}}",
    chip: "task: DOING",
    matches: (item: Item) => item.marker === "DOING",
  },
  {
    ask: "What’s left to do?",
    query: "{{query (task TODO DOING)}}",
    chip: "task: TODO | DOING",
    matches: (item: Item) => item.marker === "TODO" || item.marker === "DOING",
  },
  {
    ask: "What have I picked?",
    query: "{{query [[harvest]]}}",
    chip: "harvest",
    matches: (item: Item) => item.tag === "harvest",
  },
] as const

const pages = [...new Set(start.map((item) => item.page))]

function Task({
  item,
  onMark,
}: {
  readonly item: Item
  readonly onMark: (marker: Marker) => void
}) {
  const { marker, text, tag } = item

  return (
    <>
      {marker && (
        <button
          type="button"
          className="box"
          aria-pressed={marker === "DONE"}
          aria-label={`Done: ${text}`}
          onClick={() => {
            onMark(marker === "DONE" ? "TODO" : "DONE")
          }}
        >
          {marker === "DONE" && <Icon name="check" />}
        </button>
      )}
      {marker && marker !== "DONE" && (
        <button
          type="button"
          className="marker"
          aria-label={`${marker}: ${text}`}
          onClick={() => {
            onMark(marker === "TODO" ? "DOING" : "TODO")
          }}
        >
          {marker}
        </button>
      )}
      <span data-done={marker === "DONE" || undefined}>{text}</span>
      {tag !== undefined && <span className="tag"> #{tag}</span>}
    </>
  )
}

export function Queries() {
  const [items, setItems] = useState(start)
  const [asked, setAsked] = useState(0)
  const { chip, matches } = questions[asked] ?? questions[0]
  const results = items.filter(matches)

  const answers = [...Map.groupBy(results, (item) => item.page)].map(([page, found]) => ({
    page,
    found,
  }))

  const mark = (item: Item) => (marker: Marker) => {
    setItems((all) => all.map((other) => (other.text === item.text ? { ...other, marker } : other)))
  }

  return (
    <section className="row" aria-labelledby="queries">
      <div className="tile amber twelve asking">
        <div className="scene">
          <Sheet title="Notes" chrome className="sources">
            {pages.map((page) => (
              <div className="source" key={page}>
                <b className="from">{page}</b>
                <ul>
                  {items
                    .filter((item) => item.page === page)
                    .map((item) => (
                      <Line key={item.text} lit={matches(item)}>
                        <Task item={item} onMark={mark(item)} />
                      </Line>
                    ))}
                </ul>
              </div>
            ))}
          </Sheet>
          <div className="sheet answer" aria-live="polite">
            <p className="sheet-label">
              <Icon name="search" /> Live query
              <span>{results.length === 1 ? "1 result" : `${results.length} results`}</span>
            </p>
            <p className="chip">{chip}</p>
            {answers.map(({ page, found }) => (
              <div className="result" key={page}>
                <b className="from">{page}</b>
                <ul>
                  {found.map((item) => (
                    <Line key={item.text}>
                      <Task item={item} onMark={mark(item)} />
                    </Line>
                  ))}
                </ul>
              </div>
            ))}
            {results.length === 0 && <p className="none">No matched result</p>}
          </div>
        </div>
        <div className="asking-words">
          <Say id="queries" lead="Ask your notes a question.">
            Write tasks wherever they come up. A query finds them all, and its answer changes as
            soon as they do.
          </Say>
          <div className="questions">
            {questions.map((question, i) => (
              <button
                type="button"
                key={question.ask}
                aria-pressed={asked === i}
                onClick={() => {
                  setAsked(i)
                }}
              >
                <span>{question.ask}</span>
                <code>{question.query}</code>
              </button>
            ))}
          </div>
          <p className="aside">Logseq’s simple queries work as they are.</p>
        </div>
      </div>
    </section>
  )
}
