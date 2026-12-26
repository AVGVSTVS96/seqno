import { defineConfig } from "oxlint"
import antiSlop from "ultracite/oxlint/anti-slop"
import core from "ultracite/oxlint/core"
import react from "ultracite/oxlint/react"
import vitest from "ultracite/oxlint/vitest"

type Side = "domain" | "contract" | "pure" | "core" | "ui" | "tool"

const packages: Record<Side, readonly string[]> = {
  domain: ["domain"],
  contract: ["rpc"],
  pure: ["syntax", "query", "export", "dom"],
  core: ["graph", "index", "vault", "interop", "git"],
  ui: ["web", "site", "outliner", "editor", "plugins", "whiteboard", "pdf"],
  tool: ["sync-sim", "e2e", "lint", "bench", "fixtures", "brand"],
}

const uiToCore =
  "UI code reaches the core only through @seqno/rpc: add or use an Rpc in packages/rpc and call it from the UI. Shared types belong in @seqno/domain, and pure parsing in @seqno/syntax or @seqno/query."

const sides: ReadonlyArray<{
  files: string[]
  forbidden: readonly Side[]
  libraries?: readonly string[]
  message: string
}> = [
  {
    files: ["packages/domain/**"],
    forbidden: ["contract", "pure", "core", "ui", "tool"],
    message: "@seqno/domain is the root of the graph and imports no other @seqno package.",
  },
  {
    files: ["packages/rpc/**"],
    forbidden: ["pure", "core", "ui", "tool"],
    message: "@seqno/rpc is the contract and imports only @seqno/domain.",
  },
  {
    files: ["packages/{syntax,query,export,dom}/**"],
    forbidden: ["contract", "core", "ui", "tool"],
    message: "Pure packages import only @seqno/domain and other pure packages.",
  },
  {
    files: ["packages/{graph,index,vault,interop,git}/**"],
    forbidden: ["ui", "tool"],
    message: "Core code never imports UI code. Move the shared piece into @seqno/domain.",
  },
  {
    files: ["apps/**", "features/**"],
    forbidden: ["core", "tool"],
    libraries: ["loro-crdt", "@sqlite.org/sqlite-wasm", "node:sqlite", "isomorphic-git"],
    message: uiToCore,
  },
  {
    files: ["apps/web/src/worker/**"],
    forbidden: ["ui", "tool"],
    message: "The worker is the core side of the app and never imports UI code.",
  },
]

const effectHooks = {
  name: "react",
  importNames: ["useEffect", "useLayoutEffect", "useInsertionEffect"],
  message:
    "Derive the value during render, do the work in the event handler that caused the change, or read outside state through an @effect/atom-react atom (useAtomValue, useAtomSet).",
}

const restrictImports = ({ forbidden, libraries = [], message }: (typeof sides)[number]) => {
  const modules = forbidden.flatMap((side) => packages[side].map((name) => `@seqno/${name}`))
  const group = [...modules, ...libraries].flatMap((name) => [name, `${name}/**`])

  if (forbidden.includes("core")) {
    group.push("**/worker/**")
  }

  return ["error", { paths: [effectHooks], patterns: [{ group, message }] }]
}

export default defineConfig({
  extends: [core, react, vitest, antiSlop],
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ".claude/**",
    "fixtures/**",
    "brand/**",
    "tools/lint/anti-slop-effect/**",
  ],
  jsPlugins: [
    { name: "landmines", specifier: "@interfere/landmines" },
    { name: "no-comments", specifier: "./tools/lint/src/no-comments.ts" },
    { name: "seqno", specifier: "./tools/lint/src/plugin.ts" },
    { name: "anti-slop-effect", specifier: "./tools/lint/anti-slop-effect/index.ts" },
  ],
  options: { typeAware: true, reportUnusedDisableDirectives: "error" },
  rules: {
    "no-comments/no-comments": "error",
    "oxc/no-accumulating-spread": "error",
    "import/no-cycle": "error",
    "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
    "typescript/array-type": ["error", { default: "array-simple" }],
    "eslint/func-names": ["error", "as-needed", { generators: "never" }],
    "eslint/complexity": "off",
    "eslint/default-case": "off",
    "eslint/func-style": "off",
    "eslint/max-classes-per-file": "off",
    "eslint/no-await-in-loop": "off",
    "eslint/no-empty-function": "off",
    "eslint/no-nested-ternary": "off",
    "eslint/no-plusplus": "off",
    "eslint/no-use-before-define": "off",
    "eslint/no-void": "off",
    "eslint/prefer-destructuring": "off",
    "eslint/prefer-named-capture-group": "off",
    "promise/avoid-new": "off",
    "promise/prefer-await-to-callbacks": "off",
    "react/function-component-definition": "off",
    "react/hook-use-state": "off",
    "react/jsx-handler-names": "off",
    "typescript/consistent-return": "off",
    "unicorn/filename-case": "off",
    "unicorn/import-style": "off",
    "unicorn/no-array-for-each": "off",
    "unicorn/no-array-reduce": "off",
    "unicorn/no-await-expression-member": "off",
    "eslint/no-bitwise": "off",
    "eslint/no-redeclare": "off",
    "eslint/sort-keys": "off",
    "anti-slop/no-shape-in-symbol-names": "off",
    "unicorn/no-array-method-this-argument": "off",
    "unicorn/throw-new-error": "off",
    "no-restricted-imports": ["error", { paths: [effectHooks] }],
    "anti-slop-effect/no-manual-effect-error-tag": "error",
    "anti-slop-effect/no-service-constructor-imports": "error",
    "anti-slop-effect/prefer-effect-match": "error",
  },
  overrides: [
    {
      files: ["**/vitest.config.ts", "tools/e2e/playwright.config.ts", "tools/e2e/flows/*.ts"],
      rules: { "landmines/no-flake-masking": "error" },
    },
    {
      files: ["**/*.test.{ts,tsx}", "tools/e2e/{flows,src}/**/*.ts", "apps/desktop/src/smoke.ts"],
      rules: {
        "landmines/no-cold-import-in-test": "error",
        "landmines/no-conditional-expect": "error",
        "landmines/no-elapsed-time-bound": "error",
        "landmines/no-fixed-sleep": "error",
        "landmines/no-parameter-branch": "error",
        "landmines/no-shared-signal": "error",
        "landmines/no-silent-catch": "error",
        "landmines/no-unsignaled-poll": "error",
      },
    },
    {
      files: ["**/*.test.{ts,tsx}"],
      plugins: ["vitest"],
      rules: {
        "vitest/max-expects": "off",
        "vitest/prefer-strict-equal": "off",
        "vitest/prefer-to-be-falsy": "off",
        "vitest/prefer-to-be-truthy": "off",
        "vitest/require-top-level-describe": "off",
      },
    },
    ...sides.map((side) => ({
      files: side.files,
      rules: { "no-restricted-imports": restrictImports(side) },
    })),
    {
      files: ["features/outliner/src/virtual.tsx"],
      rules: { "react/incompatible-library": "off" },
    },
    {
      files: ["apps/web/src/**/*.{ts,tsx}", "features/*/src/**/*.{ts,tsx}"],
      rules: {
        "jsx-a11y/anchor-is-valid": "off",
        "jsx-a11y/no-redundant-roles": "off",
        "jsx-a11y/prefer-tag-over-role": "off",
        "seqno/logseq-names": "error",
      },
    },
  ],
})
