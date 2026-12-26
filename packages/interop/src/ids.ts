import { Effect } from "effect"
import { BlockId, PageId } from "@seqno/domain"

export interface ImportIds {
  readonly block: () => BlockId
  readonly page: () => PageId
}

const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0

const xoshiro128 = (seed: Uint8Array) => {
  const view = new DataView(seed.buffer, seed.byteOffset, 16)
  const s = [0, 4, 8, 12].map((at) => view.getUint32(at))

  return () => {
    const [a = 0, b = 0, c = 0, d = 0] = s
    const result = (rotl(Math.imul(b, 5) >>> 0, 7) * 9) >>> 0
    const t = (b << 9) >>> 0
    const c2 = (c ^ a) >>> 0
    const d2 = (d ^ b) >>> 0
    s[0] = (a ^ d2) >>> 0
    s[1] = (b ^ c2) >>> 0
    s[2] = (c2 ^ t) >>> 0
    s[3] = rotl(d2, 11)

    return result
  }
}

export const seededIds = (seed: Uint8Array): ImportIds => {
  const random = xoshiro128(seed)

  const uuid = () => {
    const version = (random() & 0x0f_ff) | 0x70_00
    const middle = random()
    const variant = ((middle >>> 16) & 0x3f_ff) | 0x80_00

    const tail =
      (middle & 0xff_ff).toString(16).padStart(4, "0") + random().toString(16).padStart(8, "0")

    return `00000000-0000-${version.toString(16)}-${variant.toString(16)}-${tail}`
  }

  return { block: () => BlockId.make(uuid()), page: () => PageId.make(uuid()) }
}

export const contentSeed = (parts: readonly string[]) =>
  Effect.map(
    Effect.promise(
      async () =>
        await globalThis.crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify(parts)),
        ),
    ),
    (digest) => new Uint8Array(digest),
  )
