import { afterEach, assert, describe, it, vi } from "@effect/vitest"
import {
  blockId,
  blockOf,
  caret,
  mount,
  otherBlockId,
  page,
  parentBlockId,
  press,
  text,
  typeKeys,
  unmountAll,
} from "./mount.ts"

afterEach(unmountAll)

describe("block results in [[", () => {
  it("keeps page ranking and skips the block being edited", async () => {
    const { view, popups, hits, pages } = mount("", { _tag: "End" })
    pages.push(page("Shipping"))
    hits.push({ block: blockOf("ship this one too"), path: ["Draft"] })
    typeKeys(view, "[[ship")
    await vi.waitFor(() => {
      assert.strictEqual(popups.frame()?.popup.searched, "ship")
    })
    const choices = popups.frame()?.popup.choices
    assert.deepStrictEqual(
      choices?.map((choice) => choice._tag),
      ["Page", "NewPage", "Block"],
    )
    assert.deepStrictEqual(choices?.[2], {
      _tag: "Block",
      hit: { block: blockOf("ship the editor", otherBlockId), path: ["Roadmap"] },
      ranges: [[0, 4]],
      text: "ship the editor",
    })
    press(view, "Enter")
    assert.strictEqual(text(view), "[[Shipping]]")
  })

  it("wraps to a block and replaces the entire pair in one edit before the remaining text", async () => {
    const { view, popups, commands } = mount("see  now", { _tag: "Offset", offset: 4 })
    typeKeys(view, "[[ship")
    await vi.waitFor(() => {
      assert.strictEqual(popups.frame()?.popup.searched, "ship")
    })
    press(view, "ArrowUp")
    press(view, "Enter")
    assert.deepStrictEqual(
      [text(view), caret(view), popups.frame()],
      [`see ((${otherBlockId})) now`, 44, null],
    )
    assert.deepStrictEqual(commands.at(-1), {
      _tag: "EditText",
      blockId,
      from: 4,
      to: 12,
      insert: `((${otherBlockId}))`,
    })
    typeKeys(view, "!")
    assert.strictEqual(text(view), `see ((${otherBlockId}))! now`)
  })

  it("opens the block in the sidebar with Shift+Enter and inserts its Logseq id with Mod+Enter", async () => {
    const { view, popups, actions, hits } = mount("", { _tag: "End" })
    hits.push({
      block: {
        ...blockOf("release notes", parentBlockId),
        props: { id: "6512a0c4-1111-4222-8333-444455556666" },
      },
      path: ["Roadmap", "Editor"],
    })
    typeKeys(view, "[[release")
    await vi.waitFor(() => {
      assert.strictEqual(popups.frame()?.popup.searched, "release")
    })
    press(view, "n", { ctrlKey: true })
    press(view, "Enter", { shiftKey: true })
    assert.deepStrictEqual(actions, [
      { _tag: "Open", target: { _tag: "Block", uuid: parentBlockId }, sidebar: true },
    ])
    assert.deepStrictEqual([text(view), popups.frame()?.popup.active], ["[[release]]", 1])
    press(view, "Enter", { ctrlKey: true })
    assert.strictEqual(text(view), "((6512a0c4-1111-4222-8333-444455556666))")
  })

  it("preserves the surrounding embed when a page search picks a block", async () => {
    const { view, popups } = mount("", { _tag: "End" })
    typeKeys(view, "/page embed")
    press(view, "Enter")
    typeKeys(view, "ship")
    await vi.waitFor(() => {
      assert.strictEqual(popups.frame()?.popup.searched, "ship")
    })
    press(view, "ArrowDown")
    press(view, "Enter")
    assert.deepStrictEqual([text(view), caret(view)], [`{{embed ((${otherBlockId}))}}`, 48])
  })

  it("keeps tag search page-only and block search block-only", async () => {
    const tag = mount("", { _tag: "End" })
    const block = mount("", { _tag: "End" })
    typeKeys(tag.view, "#ship")
    typeKeys(block.view, "((ship")
    await vi.waitFor(() => {
      assert.strictEqual(tag.popups.frame()?.popup.searched, "ship")
      assert.strictEqual(block.popups.frame()?.popup.searched, "ship")
    })
    assert.deepStrictEqual(
      tag.popups.frame()?.popup.choices.map((choice) => choice._tag),
      ["NewPage"],
    )
    assert.deepStrictEqual(
      block.popups.frame()?.popup.choices.map((choice) => choice._tag),
      ["Block"],
    )
    assert.isFalse(tag.searches.some((search) => search.startsWith("block:")))
    assert.isFalse(block.searches.some((search) => search.startsWith("page:")))
  })
})
