import { Actions } from "./Actions.tsx"
import { repo } from "./github.ts"
import { Hero } from "./hero/Hero.tsx"
import { Icon } from "./Icon.tsx"
import type { IconName } from "./Icon.tsx"
import { Links } from "./Links.tsx"
import { live } from "./live.ts"
import { Picture } from "./Media.tsx"
import { Log } from "./notes/Log.tsx"
import { Queries } from "./Queries.tsx"
import { Roadmap } from "./Roadmap.tsx"
import { Themes } from "./Themes.tsx"
import { Say } from "./Tile.tsx"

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
  ["Journals calendar", "xyhp915"],
  ["Word count", "benjypng"],
  ["Markdown Table Editor", "haydenull"],
  ["Markmap", "vipzhicheng"],
  ["Pomodoro timer", "sawhney17"],
  ["Quick Capture", "tankcool"],
  ["Hypothesis", "c6p"],
  ["Fenced code plus", "xyhp915"],
  ["PDF Translator", "ZYJ-3721"],
  ["Merge Pages", "benjypng"],
] as const

const more: ReadonlyArray<readonly [IconName, string, string]> = [
  ["calendar", "Journals", "A fresh page every day, with the days before it below."],
  ["search", "Search", "Every page and block, one shortcut away."],
  ["keyboard", "Vim mode", "Inside a block, and over whole blocks."],
  ["task", "Tasks", "Priorities, schedules and deadlines."],
  ["quote", "Block references", "Reuse a block anywhere. Edit it once."],
  ["math", "Math and code", "KaTeX, and code you edit in place."],
  ["export", "Export", "Markdown, OPML, HTML, or a published site."],
  ["offline", "Offline", "Opens and saves with no connection."],
]

function Bar() {
  return (
    <div className="topbar">
      <a className="lockup" href="/" aria-label="seqno" />
      <nav aria-label="Site">
        <a href={repo}>GitHub</a>
        <a className="pill" href="/app/">
          Try it
        </a>
      </nav>
    </div>
  )
}

function Intro() {
  return (
    <section className="row" aria-label="The app">
      <div className="tile twelve intro">
        <div className="intro-words">
          <p className="statement">
            A local-first outliner, rebuilt to be minimal, solid and clean.{" "}
            <span>It’s early, so keep your real notes where they are for now.</span>
          </p>
          <div className="actions">
            <Actions />
            <p className="browser">
              <span data-for="chromium">Runs in Chrome and Edge.</span>
              <span data-for="other">
                seqno runs in Chrome and Edge for now. Open this page in one of them to try it.
              </span>
              <span data-for="ios">
                Try it on a computer for now, in Chrome or Edge. The iOS app comes later.
              </span>
            </p>
          </div>
        </div>
        <figure className="showcase" ref={live}>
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
      </div>
    </section>
  )
}

function Story() {
  return (
    <section className="row" aria-label="Why seqno">
      <div className="tile five words">
        <Say lead="Looks and feels like Logseq, and opens your Logseq graphs." />
      </div>
      <figure className="tile seven words note">
        <blockquote>
          A couple of years ago I watched my favorite note-taking app get worse and worse, so I
          decided to rebuild it on a stack of really nice technologies. The goal is to keep it as
          minimal as possible while making it as solid and clean as I can.
        </blockquote>
        <figcaption>
          <a href={bassim}>bassim</a>
        </figcaption>
      </figure>
    </section>
  )
}

function Local() {
  return (
    <section className="row" aria-label="Where your notes live">
      <div className="tile four small">
        <div className="scene train" aria-hidden="true">
          <div>
            <p>
              <Icon name="offline" /> No connection
            </p>
            <ul>
              <li>Tunnel, then another tunnel</li>
              <li>Still writing</li>
            </ul>
          </div>
        </div>
        <Say as="h3" lead="There’s no seqno server.">
          No account either. Your notes stay on your device.
        </Say>
      </div>
      <div className="tile four small">
        <div className="scene folder" aria-hidden="true">
          <p>
            <Icon name="folder" /> my-graph
          </p>
          <ul>
            <li>
              <Icon name="folder" /> journals
            </li>
            <li>
              <Icon name="folder" /> pages
            </li>
            <li data-lit>
              <Icon name="folder" /> updates
            </li>
          </ul>
        </div>
        <Say as="h3" lead="The log sits beside your markdown.">
          A few small files, next to your Logseq pages.
        </Say>
      </div>
      <div className="tile four small">
        <div className="scene merge" aria-hidden="true">
          <p>
            Order the <mark>brass</mark> hinges
          </p>
          <p>
            Order the hinges <mark>today</mark>
          </p>
          <p>
            Order the <mark>brass</mark> hinges <mark>today</mark>
          </p>
        </div>
        <Say as="h3" lead="Two devices, one page.">
          Built to merge without conflicts. A test on two Macs is next.
        </Say>
      </div>
    </section>
  )
}

function Marketplace() {
  return (
    <section className="row" aria-labelledby="marketplace">
      <div className="tile eight looks-tile">
        <Say id="marketplace" lead="Bring your theme.">
          Logseq themes install from the marketplace and run unchanged.
        </Say>
        <Themes />
      </div>
      <div className="tile four plugins-tile">
        <Say as="h3" lead="And your plugins.">
          These all work so far.
        </Say>
        <ul className="plugins">
          {plugins.map(([name, author]) => (
            <li key={name}>
              {name} <span>{author}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Rest() {
  return (
    <section className="row" aria-label="Whiteboards and PDFs">
      <div className="tile six shot">
        <Picture
          name="board"
          alt="A whiteboard with garden beds, arrows and the Three Sisters page open on it"
          width={1280}
          height={800}
          sizes="(min-width: 900px) 900px, 170vw"
        />
        <Say as="h3" lead="Whiteboards.">
          Draw, connect, and drop in live pages.
        </Say>
      </div>
      <div className="tile six shot">
        <Picture
          name="paper"
          alt="A PDF with two highlighted passages, each listed as a block beside it"
          width={1280}
          height={800}
          sizes="(min-width: 900px) 900px, 170vw"
        />
        <Say as="h3" lead="PDFs.">
          Highlight a passage and it becomes a block.
        </Say>
      </div>
    </section>
  )
}

function More() {
  return (
    <section className="row" aria-label="Also in seqno">
      <ul className="tile twelve more">
        {more.map(([icon, name, text]) => (
          <li key={name}>
            <Icon name={icon} />
            <h3>{name}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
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

function Grain() {
  return (
    <filter
      id="grain"
      x="-10%"
      y="-10%"
      width="120%"
      height="120%"
      colorInterpolationFilters="sRGB"
    >
      <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="soft" />
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.85"
        numOctaves={3}
        seed={4}
        result="noise"
      />
      <feDisplacementMap
        in="soft"
        in2="noise"
        scale="5"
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
        <Grain />
      </svg>
      <Hero />
      <main>
        <Bar />
        <div className="wall">
          <Intro />
          <Story />
          <Log />
          <Local />
          <Links />
          <Queries />
          <Marketplace />
          <Rest />
          <More />
        </div>
      </main>
      <div className="closing field">
        <Roadmap />
        <Footer />
      </div>
    </>
  )
}
