import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { encode } from "./encode.ts"

const scratch = mkdtempSync(join(tmpdir(), "seqno-media-"))
const margin = 96
const top = 24

for (const theme of ["light", "dark"]) {
  const showcase = join(scratch, `showcase-${theme}.png`)

  const source = resolve(
    import.meta.dirname,
    "../../../../docs/screenshots",
    `showcase-${theme}.png`,
  )

  const geometry = `2880x${1800 - top}+${margin}+${margin + top}`
  execFileSync("magick", [source, "-crop", geometry, "+repage", showcase])
  encode(showcase, `showcase-${theme}`, [800, 1440, 2256])
}

rmSync(scratch, { recursive: true })
