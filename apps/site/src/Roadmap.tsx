import { Actions } from "./Actions.tsx"
import { repo } from "./github.ts"
import { colorsOf, createSchool, run } from "./hero/school.ts"
import { reduced } from "./reveal.ts"
import { vars } from "./vars.ts"

const stages = [
  {
    when: "now",
    hold: 0,
    what: ["The web app, in Chrome and Edge.", "Desktop test builds for macOS, Windows and Linux."],
  },
  { when: "next", hold: 0.47, what: ["Sync, tested on two Macs.", "Signed desktop releases."] },
  { when: "later", hold: 1, what: ["iOS, with iCloud Drive."] },
] as const

const zoom = 2.5

function start(section: HTMLElement | null) {
  const canvas = section?.querySelector("canvas")

  if (!section || !canvas) {
    return
  }

  const base = () => section.getBoundingClientRect()

  const school = createSchool(canvas, {
    zoom,
    bounds: () => {
      const { left, top } = base()
      const open = section.querySelector(".open-water")?.getBoundingClientRect()

      return {
        x: ((open?.left ?? 0) - left) / zoom,
        y: ((open?.top ?? 0) - top) / zoom,
        w: (open?.width ?? 0) / zoom,
        h: (open?.height ?? 0) / zoom,
      }
    },
  })

  const swim = run(canvas, section, school, {
    still: reduced(),
    colors: () => colorsOf(section),
    build: (first) => {
      const { left, top } = base()
      school.measure()
      school.arrange(
        [...section.querySelectorAll<HTMLElement>(".berth")].map((berth, row) => {
          const box = berth.getBoundingClientRect()

          return {
            x: (box.left - left + box.width / 2) / zoom,
            y: (box.top - top + box.height / 2) / zoom,
            row,
            depth: 0,
            parent: -1,
            bar: 0,
            tone: "ink",
            hold: Number(berth.dataset.hold),
          }
        }),
      )

      if (!first) {
        school.rest()
      }
    },
  })

  return swim.stop
}

export function Roadmap() {
  return (
    <section className="roadmap" aria-labelledby="roadmap" ref={start}>
      <canvas aria-hidden="true" />
      <div className="wrap">
        <h2 className="h" id="roadmap">
          Some of it has settled. Some of it is still swimming.
        </h2>
        <div className="sea">
          <dl>
            {stages.map(({ when, hold, what }) => (
              <div className="stage-row" key={when} data-when={when}>
                <dt>{when}</dt>
                {what.map((line) => (
                  <dd key={line}>
                    <span
                      className="berth"
                      data-hold={hold}
                      style={vars({ "--hold": hold })}
                      aria-hidden="true"
                    />
                    {line}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
          <div className="open-water" />
        </div>
        <div className="close">
          <Actions />
          <p>
            Trying it with a Logseq graph? Use a copy for now, and{" "}
            <a href={`${repo}/blob/main/docs/roadmap.md`}>read the roadmap</a>, known gaps and all.
          </p>
        </div>
      </div>
    </section>
  )
}
