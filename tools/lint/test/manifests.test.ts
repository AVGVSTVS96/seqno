import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { expect, test } from "vitest"

const root = join(import.meta.dirname, "../../..")

const isObject = (value: unknown): value is object => value !== null && typeof value === "object"

test("pins loro-crdt to exactly 1.16.4 in every workspace manifest", () => {
  const directories = execFileSync(
    "pnpm",
    ["--recursive", "list", "--depth", "-1", "--parseable"],
    {
      cwd: root,
      encoding: "utf-8",
    },
  )

  const sections = new Set([
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ])

  const pins = []

  for (const directory of directories.trim().split(/\r?\n/u)) {
    const file = join(directory, "package.json")
    const manifest: unknown = JSON.parse(readFileSync(file, "utf-8"))

    if (!isObject(manifest)) {
      throw new Error(`Invalid manifest: ${file}`)
    }

    for (const [section, dependencies] of Object.entries(manifest)) {
      if (sections.has(section) && isObject(dependencies) && "loro-crdt" in dependencies) {
        pins.push({
          location: `${relative(root, file)} ${section}`,
          version: dependencies["loro-crdt"],
        })
      }
    }
  }

  expect(pins.length).toBeGreaterThan(0)
  expect(pins.filter(({ version }) => version !== "1.16.4")).toEqual([])
})
