# seqno site copy

Final copy. Use it word for word. Text in `code` shows as code. Notes in _(italics)_ are for the designer, not the page. Anything tagged **next** or **later** isn't built yet and has to look it (muted, with a small mono tag).

The page, in order:

```
hero          label + live number, wordmark
intro         one line, two buttons, the live app
story         what it is, and why bassim made it
log           a page you can edit, its edits numbered
local         no server, beside your markdown, two devices
links         link a page, and it links back
queries       ask your notes a question
marketplace   one page in five themes, the plugins that work so far
rest          whiteboards, PDFs
more          eight things in a line each
roadmap       now / next / later
footer
```

## Page

- `<title>`: seqno · a local-first outliner
- Meta description: A local-first outliner that looks and feels like Logseq and opens your Logseq graphs. A work in progress you can try in your browser.
- `og:title`: seqno
- `og:description`: A local-first outliner, rebuilt to be minimal, solid and clean. Work in progress: try it in your browser.
- OG image: the wordmark, the label WORK IN PROGRESS, and "A local-first outliner, rebuilt to be minimal, solid and clean." _(No build number on the OG image. It's a still picture, so the number would go stale.)_

## Hero

_(Buzz's hero: a huge lowercase wordmark, a tiny mono label, two short lines, two buttons. The top edge of the screenshot can peek in below; nothing else is above the fold.)_

### Headline

The wordmark is the headline people see. The first line under it is the headline that explains it. Options for that line:

1. **A local-first outliner, rebuilt to be minimal, solid and clean.** ← pick
2. An outliner that looks and feels like Logseq, and opens your Logseq graphs.
3. My favorite outliner, rebuilt to be minimal, solid and clean.
4. A local-first outliner, as minimal, solid and clean as I can make it.
5. Outlines on your own devices, merged without conflicts.

Why 1: it's the README's own one-liner ("a local-first outliner") plus the three things Bassim is going for, in his words. "Rebuilt" carries the story quietly without naming anyone, and the screenshot caption right below answers "rebuilt from what?". 2 is the strongest hook for Logseq users, but it leads with someone else's name and makes seqno sound like a copy, so it works better as the caption, where it is. 3 and 4 are the warmest, but their "my" and "I" arrive before we've met Bassim. 5 leads with a promise that is still partly **next** (two real devices).

### Tagline

The two lines under the wordmark, in this order:

> A local-first outliner, rebuilt to be minimal, solid and clean.
> It's early, so keep your real notes where they are for now.

_(One line each on desktop, like Buzz's "Where people and agents work together. / Come test the early stages with us." Let each wrap naturally on phones.)_

Runners-up for the second line:

- It's early. Come try it in your browser.
- It's early, so don't move your notes in yet.
- A work in progress, built in the open.

Why the pick: it's the honest status (not ready for real notes) said the way a friend would say it, and it leaves the inviting to the button right under it.

### Label and live number

This is the work-in-progress element. It's one line of mono above the wordmark, in Buzz's DEVELOPER PREVIEW spot (and Logseq 2021's "Beta testing" pill).

```
WORK IN PROGRESS · NO. 192
```

- **WORK IN PROGRESS** is static.
- **NO. 192** is the live number of commits on seqno's `main`. "No." is the "no" in seqno: sequence number, seq. no. It links to github.com/AVGVSTVS96/seqno/commits/main.

Tooltip, on hover and on keyboard focus (sentence case, never uppercase, so seqno stays lowercase):

> 192 changes so far, the last one 3 hours ago. Every edit you make in seqno gets a number like this in its edit log. That's the name: seqno, short for sequence number.

How "the last one … ago" reads: just now · 4 minutes ago · an hour ago · 3 hours ago · yesterday · 4 days ago · on Oct 6.

_(The number is always real. Bake the count in at build time and fetch the live one on load. If the live count is higher, roll the digits once from the baked number to the new one; that's the only motion it ever makes. If the fetch fails, show the baked number and drop "the last one … ago" from the tooltip. Never tick it up on a timer.)_

_(If the design wants the label and the number apart, the number can sit alone as a thin strip at the bottom of the hero: `no. 192 · updated 3 hours ago`, lowercase, same tooltip.)_

### Buttons

- Primary: **Try it in your browser** _(the live web app)_
- Secondary: **GitHub** _(github.com/AVGVSTVS96/seqno)_

Under the buttons, small:

> Runs in Chrome and Edge. Your notes never leave your device.

On Safari or Firefox, swap that line for:

> seqno runs in Chrome and Edge for now. Open this page in one of them to try it.

On an iPhone or iPad, swap it for:

> Try it on a computer for now, in Chrome or Edge. The iOS app comes later.

_(The app itself doesn't warn Safari and Firefox yet, so the site has to.)_

## Tiles

_(The first sentence is in ink, the rest is muted. The words inside the redrawn app pages are in the components.)_

> **A local-first outliner, rebuilt to be minimal, solid and clean.** It’s early, so keep your real notes where they are for now.

> **Looks and feels like Logseq, and opens your Logseq graphs.**

> A couple of years ago I watched my favorite note-taking app get worse and worse, so I decided to rebuild it on a stack of really nice technologies. The goal is to keep it as minimal as possible while making it as solid and clean as I can. _(Bassim's words, signed.)_

> **Every page is an outline, and every edit gets a number.** Go on, change this one. seqno writes each edit to a log on your device and builds the page from it. That’s the name: seqno, short for sequence number.

> **There’s no seqno server.** No account either. Your notes stay on your device.

> **The log sits beside your markdown.** A few small files, next to your Logseq pages.

> **Two devices, one page.** Built to merge without conflicts. A test on two Macs is next.

> **Link a page as you type.** Two brackets and a couple of letters. Pick one above.

> **The page links back by itself.** Every block that points to it is there, and so are the ones that only mention it.

> **Ask your notes a question.** Write tasks wherever they come up. A query finds them all, and its answer changes as soon as they do. _(Then the questions, each with the query behind it, and "Logseq’s simple queries work as they are.")_

> **Bring your theme.** Logseq themes install from the marketplace and run unchanged.

> **And your plugins.** These all work so far. _(Only ones `docs/roadmap.md` lists as proven.)_

> **Whiteboards.** Draw, connect, and drop in live pages.

> **PDFs.** Highlight a passage and it becomes a block.

## Roadmap

### Some of it has settled. Some of it is still swimming.

```
now     The web app, in Chrome and Edge.
        Desktop test builds for macOS, Windows and Linux.
next    Sync, tested on two Macs.
        Signed desktop releases.
later   iOS, with iCloud Drive.
```

> Trying it with a Logseq graph? Use a copy for now, and read the roadmap, known gaps and all.

## Footer

> Built with TypeScript 7, Effect 4, Loro, SQLite, React 19, CodeMirror 6 and Vite 8.

> seqno is MIT licensed, by bassim. Hero inspired by Buzz. Not affiliated with Logseq.
