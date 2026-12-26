import { Actions } from "./Actions.tsx"
import { repo } from "./github.ts"
import { Hero } from "./hero/Hero.tsx"
import { live } from "./live.ts"
import { Loop, Picture } from "./Media.tsx"
import { Log } from "./notes/Log.tsx"
import { Outline } from "./notes/Outline.tsx"
import { Roadmap } from "./Roadmap.tsx"
import { Themes } from "./Themes.tsx"

const bassim = "https://github.com/AVGVSTVS96"

const stack = [
  ["TypeScript 7", "https://www.typescriptlang.org"],
  ["Effect 4", "https://effect.website"],
  ["Loro", "https://loro.dev"],
  ["SQLite", "https://sqlite.org/wasm"],
  ["React 19", "https://react.dev"],
  ["CodeMirror 6", "https://codemirror.net"],
  ["Vite 8", "https://vite.dev"],
] as const

const plugins = [
  "Journals calendar",
  "Word count",
  "Markdown Table Editor",
  "Pomodoro timer",
  "Random Note",
  "Markmap",
  "Merge Pages",
  "Quick Capture",
  "Log-Stats",
  "Hypothesis",
  "Assets plus",
  "PDF Translator",
  "Fenced code plus",
  "Display Math",
  "Extensions plus",
] as const

function Intro() {
  return (
    <section className="wrap intro">
      <p className="h">A local-first outliner, rebuilt to be minimal, solid and clean.</p>
      <div className="actions">
        <Actions />
        <p className="browser">
          <span data-for="chromium">
            It’s early, so keep your real notes where they are for now. Runs in Chrome and Edge.
          </span>
          <span data-for="other">
            seqno runs in Chrome and Edge for now. Open this page in one of them to try it.
          </span>
          <span data-for="ios">
            Try it on a computer for now, in Chrome or Edge. The iOS app comes later.
          </span>
        </p>
      </div>
    </section>
  )
}

function Showcase() {
  return (
    <figure className="showcase wrap" ref={live}>
      <div className="slot">
        <div className="window">
          <div className="chrome">
            <button className="zoom" type="button" aria-expanded="false">
              <svg className="open" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />
              </svg>
              <svg className="shut" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 4v6h6M10 20v-6H4M20 4l-6 6M4 20l6-6" />
              </svg>
              <span>Full screen</span>
            </button>
          </div>
          <div className="screen">
            <Picture
              name="showcase"
              phone={[400, 600]}
              alt="A seqno page with properties, headings, links, tags and nested blocks"
              width={1440}
              height={888}
              sizes="(min-width: 1176px) 1128px, calc(100vw - 48px)"
            />
            <button className="shield" type="button" aria-label="Try seqno right here">
              <span>Click to try it</span>
            </button>
          </div>
        </div>
      </div>
    </figure>
  )
}

function Story() {
  return (
    <section className="story wrap" aria-label="A note from bassim">
      <h2 className="h">Looks and feels like Logseq, and opens your Logseq graphs.</h2>
      <div>
        <p>
          A couple of years ago I watched my favorite note-taking app get worse and worse, so I
          decided to rebuild it on a stack of really nice technologies. The goal is to keep it as
          minimal as possible while making it as solid and clean as I can.
        </p>
        <p>
          <a href={bassim}>bassim</a>
        </p>
      </div>
    </section>
  )
}

function Pages() {
  return (
    <section className="pages wrap" aria-labelledby="pages">
      <div className="head">
        <h2 className="h" id="pages">
          Every page is an outline.
        </h2>
        <p>This one too. Go on, change it.</p>
      </div>
      <Outline />
    </section>
  )
}

function Links() {
  return (
    <section className="links wrap" aria-labelledby="links">
      <div className="brackets">
        <span className="grain" aria-hidden="true">
          [[
        </span>
        <h2 className="h" id="links">
          Links go both ways.
        </h2>
        <span className="grain" aria-hidden="true">
          ]]
        </span>
      </div>
      <div className="pair">
        <figure>
          <div className="plate">
            <Picture
              name="typing"
              phone={[400, 245]}
              alt="Typing two brackets and Gar in a block opens a list with the Garden Plan page"
              width={600}
              height={288}
              sizes="(min-width: 900px) 48vw, 100vw"
            />
          </div>
          <figcaption>
            Type <code>[[</code> to link any page.
          </figcaption>
        </figure>
        <figure>
          <div className="plate">
            <Picture
              name="references"
              phone={[400, 474]}
              alt="The Garden Plan page listing the blocks that link to it"
              width={600}
              height={432}
              sizes="(min-width: 900px) 48vw, 100vw"
            />
          </div>
          <figcaption>
            That page shows every block that links back, even the ones that only mention it.
          </figcaption>
        </figure>
      </div>
    </section>
  )
}

function Queries() {
  return (
    <section className="queries wrap" aria-labelledby="queries">
      <p className="ask grain" aria-hidden="true">
        <span>{"{{query "}</span>
        <span>(task NOW </span>
        <span>{"DOING)}}"}</span>
      </p>
      <div className="answer">
        <div className="head">
          <h2 className="h" id="queries">
            Queries stay live.
          </h2>
          <p>Logseq’s simple queries run unchanged, and their results update as you type.</p>
        </div>
        <div className="plate">
          <Loop
            name="queries"
            phone={[400, 720]}
            alt="A query block listing tasks, updating as one changes"
            width={1200}
            height={840}
            sizes="(min-width: 900px) 760px, 100vw"
          />
        </div>
      </div>
    </section>
  )
}

function Marketplace() {
  return (
    <section className="marketplace wrap" aria-labelledby="marketplace">
      <h2 className="h" id="marketplace">
        Logseq’s themes and plugins run here, unchanged.
      </h2>
      <Themes />
      <div className="tried">
        <h3>Plugins tried so far</h3>
        <ul>
          {plugins.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Rest() {
  return (
    <section className="rest wrap" aria-label="Whiteboards and PDFs">
      <figure>
        <div className="plate">
          <Picture
            name="board"
            alt="A whiteboard with garden beds, arrows and the Three Sisters page open on it"
            width={1280}
            height={800}
            sizes="(min-width: 900px) 64vw, 100vw"
          />
        </div>
        <figcaption>
          <h2>Whiteboards</h2>
          Draw, connect, and set live pages down on the board.
        </figcaption>
      </figure>
      <figure>
        <div className="plate">
          <Picture
            name="paper"
            alt="A PDF with two highlighted passages, each listed as a block beside it"
            width={1280}
            height={800}
            sizes="(min-width: 900px) 64vw, 100vw"
          />
        </div>
        <figcaption>
          <h2>PDFs</h2>
          Highlight a passage and it becomes a block.
        </figcaption>
      </figure>
    </section>
  )
}

function Footer() {
  return (
    <footer className="footer wrap">
      <p>
        Built with{" "}
        {stack.map(([name, href], i) => (
          <span key={name}>
            <a href={href}>{name}</a>
            {i < stack.length - 2 ? ", " : i === stack.length - 2 ? " and " : "."}
          </span>
        ))}
      </p>
      <p>
        <a href={repo}>seqno</a> is MIT licensed, by <a href={bassim}>bassim</a>. Hero inspired by{" "}
        <a href="https://buzz.xyz">Buzz</a>. Not affiliated with Logseq.
      </p>
    </footer>
  )
}

interface GrainProps {
  readonly id: string
  readonly blur: number
  readonly spread: number
  readonly fine: number
}

function Grain({ id, blur, spread, fine }: GrainProps) {
  return (
    <filter id={id} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="soft" />
      <feTurbulence
        type="fractalNoise"
        baseFrequency={fine}
        numOctaves={3}
        seed={4}
        result="noise"
      />
      <feDisplacementMap
        in="soft"
        in2="noise"
        scale={spread}
        xChannelSelector="R"
        yChannelSelector="G"
      />
      <feComponentTransfer>
        <feFuncA type="linear" slope="1.8" intercept="-0.3" />
      </feComponentTransfer>
    </filter>
  )
}

export function App() {
  return (
    <>
      <svg className="filters" aria-hidden="true">
        <Grain id="grain" blur={3.4} spread={13} fine={0.7} />
        <Grain id="grain-fine" blur={1.3} spread={6} fine={0.95} />
      </svg>
      <div className="opening field">
        <Hero />
        <Intro />
      </div>
      <main>
        <Showcase />
        <Story />
        <Pages />
        <Log />
        <Links />
        <Queries />
        <Marketplace />
        <Rest />
      </main>
      <div className="closing field">
        <Roadmap />
        <Footer />
      </div>
    </>
  )
}
