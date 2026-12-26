import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"

const root = join(import.meta.dirname, "../../..")

const coreImports = `import { LoroDoc } from "loro-crdt"
import { initSync } from "loro-crdt/web/loro_wasm.js"
import type { Database } from "@sqlite.org/sqlite-wasm"
export { DatabaseSync } from "node:sqlite"
export const git = async () => import("isomorphic-git/http/web")
export const probe = (db: Database) => [LoroDoc, initSync, db]
`

const probes = {
  "apps/web/test/check.test.ts": `import { expect, it } from "vitest"
it("always checks", async () => {
  await new Promise((resolve) => setTimeout(resolve, 500))
  if (Date.now() > 1) expect(2).toBe(2)
})
`,
  "apps/web/src/lint-libraries.ts": coreImports,
  "apps/web/src/worker/lint-libraries.ts": coreImports,
  "features/editor/src/lint-libraries.ts": coreImports,
  "features/editor/src/lint-probe.tsx":
    'import { useEffect } from "react"\nimport { openGraph } from "@seqno/graph"\nexport const probe = [useEffect, openGraph]\n',
  "apps/web/src/lint-probe.ts":
    'import { boot } from "./worker/main.ts"\nexport const probe = boot\n',
  "apps/web/src/worker/lint-probe.ts":
    'import { Outliner } from "@seqno/outliner"\nexport const probe = Outliner\n',
  "packages/domain/src/lint-probe.ts":
    'import { CoreRpcs } from "@seqno/rpc"\nexport const probe = CoreRpcs\n',
  "packages/syntax/src/lint-probe.ts": "export const probe = (value: any) => value as string\n",
} satisfies Record<string, string>

interface Diagnostic {
  readonly code: string
  readonly help?: string
  readonly filename: string
}

const isReport = (value: unknown): value is { diagnostics: readonly Diagnostic[] } =>
  value !== null &&
  typeof value === "object" &&
  "diagnostics" in value &&
  Array.isArray(value.diagnostics)

const lint = (): readonly Diagnostic[] => {
  const cwd = mkdtempSync(join(tmpdir(), "seqno-lint-"))

  try {
    symlinkSync(join(root, "oxlint.config.ts"), join(cwd, "oxlint.config.ts"))
    symlinkSync(join(root, "tools"), join(cwd, "tools"), "dir")
    symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "dir")

    for (const [file, code] of Object.entries(probes)) {
      const path = join(cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, code)
    }

    const result = spawnSync("oxlint", ["--format", "json", ...Object.keys(probes)], {
      cwd,
      encoding: "utf-8",
    })

    if (result.status !== 1) {
      throw (
        result.error ?? new Error(`Expected lint violations, got ${result.status} ${result.stderr}`)
      )
    }

    const report: unknown = JSON.parse(result.stdout)

    if (!isReport(report)) {
      throw new Error("Invalid oxlint report")
    }

    return report.diagnostics
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe("oxlint.config.ts", () => {
  const diagnostics = lint()

  const errorsIn = (file: string) =>
    diagnostics
      .filter((diagnostic) => diagnostic.filename === file)
      .map((diagnostic) => `${diagnostic.code} ${diagnostic.help ?? ""}`)

  it("rejects sleep-based tests and assertions that can be skipped", () => {
    const errors = errorsIn("apps/web/test/check.test.ts").join("\n")
    expect(errors).toContain("landmines(no-fixed-sleep)")
    expect(errors).toContain("landmines(no-conditional-expect)")
  })

  it("keeps UI code off useEffect and off the core packages", () => {
    const errors = errorsIn("features/editor/src/lint-probe.tsx").join("\n")
    expect(errors).toContain("Derive the value during render")
    expect(errors).toContain("UI code reaches the core only through @seqno/rpc")
  })

  it("keeps the app's UI from importing its worker", () => {
    expect(errorsIn("apps/web/src/lint-probe.ts").join("\n")).toContain(
      "UI code reaches the core only through @seqno/rpc",
    )
  })

  it.each(["apps/web/src", "features/editor/src"])(
    "keeps core libraries out of %s",
    (directory) => {
      const errors = errorsIn(`${directory}/lint-libraries.ts`)
      expect(errors.filter((error) => error.includes("UI code reaches the core"))).toHaveLength(5)
    },
  )

  it("lets the worker import core libraries", () => {
    expect(errorsIn("apps/web/src/worker/lint-libraries.ts").join("\n")).not.toContain(
      "no-restricted-imports",
    )
  })

  it("keeps the worker off UI packages", () => {
    expect(errorsIn("apps/web/src/worker/lint-probe.ts").join("\n")).toContain(
      "The worker is the core side of the app and never imports UI code",
    )
  })

  it("keeps @seqno/domain the root of the graph", () => {
    expect(errorsIn("packages/domain/src/lint-probe.ts").join("\n")).toContain(
      "@seqno/domain is the root of the graph",
    )
  })

  it("bans any and type assertions", () => {
    const errors = errorsIn("packages/syntax/src/lint-probe.ts").join("\n")
    expect(errors).toContain("no-explicit-any")
    expect(errors).toContain("consistent-type-assertions")
  })
})
