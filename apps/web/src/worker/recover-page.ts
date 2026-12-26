import { Effect, Option, Result } from "effect"
import { newBlockId, newPageId, normalizePageName } from "@seqno/domain"
import type { Block, BlockId, Page, Props } from "@seqno/domain"
import { classify, mirrorPath, readFileTree } from "@seqno/interop"
import type { LogseqConfig, LogseqSyntax } from "@seqno/interop"
import type { PageTree, SkippedFile } from "@seqno/rpc"
import { StorageFailed } from "@seqno/vault"
import { fileStat } from "./mirror.ts"
import type { GraphPlace } from "./place.ts"

const blockRef = /\(\(([0-9a-f-]{36})\)\)/giu

const copyBlocks = (blocks: readonly Block[], page: Page) =>
  Effect.gen(function* () {
    const ids = new Map<string, BlockId>()

    for (const block of blocks) {
      const id = yield* newBlockId
      ids.set(block.id, id)
      const written = block.props["id"]

      if (written !== undefined && !ids.has(written.toLowerCase())) {
        ids.set(written.toLowerCase(), id)
      }
    }

    const replace = (text: string) =>
      text.replaceAll(blockRef, (ref, old: string) => {
        const id = ids.get(old.toLowerCase())

        return id === undefined ? ref : `((${id}))`
      })

    return blocks.map((block) => {
      const id = ids.get(block.id) ?? block.id

      return {
        ...block,
        id,
        pageId: page.id,
        parentId: block.parentId === null ? null : (ids.get(block.parentId) ?? null),
        text: replace(block.text),
        props: Object.fromEntries(
          Object.entries(block.props).map(([key, value]) => [
            key,
            key === "id" ? id : replace(value),
          ]),
        ),
      }
    })
  })

const retitle = (props: Props, title: string) =>
  Object.fromEntries(
    Object.entries(props).map(([key, value]) => [
      key,
      key.toLowerCase() === "title" ? title : value,
    ]),
  )

export const recoverPage = (
  place: GraphPlace,
  config: LogseqConfig,
  syntax: LogseqSyntax["Service"],
  file: SkippedFile,
  pages: readonly Page[],
) =>
  Effect.gen(function* () {
    const { path } = file
    const type = classify(path, config)
    const failed = (reason: string) => new StorageFailed({ path, reason })

    if (Option.isNone(type) || file.copy === undefined || path.split("/").includes("..")) {
      return yield* failed("This file cannot be recovered as a page.")
    }

    const bytes = yield* place.storage.read(path)

    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      catch: () => failed("Convert this file to UTF-8 first."),
    })

    const id = yield* newPageId
    let source: PageTree

    if (file.copy === "Text" && /\.txt$/iu.test(path) && !text.includes("\0")) {
      const title = path.slice(path.lastIndexOf("/") + 1, -4)
      source = {
        page: { id, name: normalizePageName(title), title, journalDay: null, props: {} },
        blocks: [
          { id: yield* newBlockId, pageId: id, parentId: null, text, props: {}, collapsed: false },
        ],
      }
    } else if (
      file.copy === "Page" &&
      Result.isSuccess(type.value) &&
      type.value.success.kind !== "whiteboard"
    ) {
      const parsed = readFileTree(type.value.success, text, config, syntax)

      if (Result.isFailure(parsed)) {
        return yield* failed(parsed.failure)
      }

      source = parsed.success.tree
    } else {
      return yield* failed("This file cannot be recovered as a page.")
    }

    const names = new Set(pages.map((page) => page.name))
    const title = `${source.page.title} (recovered)`
    const name = normalizePageName(title)

    const page = {
      ...source.page,
      title,
      id,
      name,
      props: retitle(source.page.props, title),
      journalDay: null,
    }

    if (
      names.has(name) ||
      (yield* fileStat(place.file)(mirrorPath(page, config)))._tag !== "Missing"
    ) {
      return yield* failed(
        `A page named “${title}” already exists. Rename it before importing another copy.`,
      )
    }

    return { page, blocks: yield* copyBlocks(source.blocks, page) }
  })
