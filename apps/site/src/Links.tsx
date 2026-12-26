import { useState } from "react"
import { Icon } from "./Icon.tsx"
import { Line, PageLink, Sheet } from "./notes/Sheet.tsx"
import { Say } from "./Tile.tsx"

const pages = [
  {
    name: "Cold frame",
    references: [
      { from: "Garden", before: "Lettuce moves into the ", after: " in March" },
      { from: "Shopping", before: "Two brass hinges for the ", after: "" },
    ],
  },
  {
    name: "Compost",
    references: [
      { from: "Garden", before: "Feed the soil, not the plants: ", after: " on top" },
      { from: "Winter jobs", before: "Turn the ", after: " before the frost" },
    ],
  },
] as const

export function Links() {
  const [open, setOpen] = useState(0)
  const [linked, setLinked] = useState(false)
  const page = pages[open] ?? pages[0]
  const written = "Coffee grounds are good for the "

  return (
    <section className="row" aria-labelledby="links">
      <div className="tile six linking">
        <div className="scene">
          <Sheet title="Today" chrome className="close-up">
            <ul>
              <Line>Slow morning, rain until ten</Line>
              <Line>
                {written}
                {linked ? (
                  <button
                    type="button"
                    className="relink"
                    aria-label={`${page.name}. Pick another page`}
                    onClick={() => {
                      setLinked(false)
                    }}
                  >
                    <PageLink>{page.name}</PageLink>
                  </button>
                ) : (
                  <span className="typing">[[co</span>
                )}
              </Line>
            </ul>
            <div className="popup" data-open={!linked || undefined} inert={linked}>
              {pages.map(({ name }, i) => (
                <button
                  type="button"
                  key={name}
                  data-active={open === i || undefined}
                  onPointerEnter={() => {
                    setOpen(i)
                  }}
                  onFocus={() => {
                    setOpen(i)
                  }}
                  onClick={() => {
                    setOpen(i)
                    setLinked(true)
                  }}
                >
                  <Icon name="file" />
                  <span>
                    <mark>{name.slice(0, 2)}</mark>
                    {name.slice(2)}
                  </span>
                </button>
              ))}
            </div>
          </Sheet>
        </div>
        <Say id="links" lead="Link a page as you type.">
          Two brackets and a couple of letters. Pick one above.
        </Say>
      </div>
      <div className="tile six">
        <div className="scene">
          <Sheet title={page.name} chrome className="arrivals">
            <p className="sheet-label">
              Linked references <span>{page.references.length + (linked ? 1 : 0)}</span>
            </p>
            {linked && (
              <div className="reference fresh" key={page.name}>
                <b className="from">Today</b>
                <Reference before={written} name={page.name} after="" />
              </div>
            )}
            {page.references.map(({ from, before, after }) => (
              <div className="reference" key={before}>
                <b className="from">{from}</b>
                <Reference before={before} name={page.name} after={after} />
              </div>
            ))}
          </Sheet>
        </div>
        <Say as="h3" lead="The page links back by itself.">
          Every block that points to it is there, and so are the ones that only mention it.
        </Say>
      </div>
    </section>
  )
}

function Reference({ before, name, after }: { before: string; name: string; after: string }) {
  return (
    <ul>
      <Line>
        {before}
        <PageLink>{name}</PageLink>
        {after}
      </Line>
    </ul>
  )
}
