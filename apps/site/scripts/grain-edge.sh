#!/bin/sh
# The grainy edge between a colored field and the page: solid at the top, sparse at the bottom, repeating sideways.
cd "$(dirname "$0")/../src/assets" || exit 1
node -e '
let s = 4
const random = () => { s = (s * 48271) % 2147483647; return s / 2147483647 }
const [w, h] = [1024, 192]
const pixels = Buffer.alloc(w * h)
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const t = 1 - (y + 0.5) / h
  const density = t * t * (3 - 2 * t)
  pixels[y * w + x] = Math.max(0, Math.min(255, (density ** 1.25 - random()) * 900))
}
process.stdout.write(`P5 ${w} ${h} 255\n`)
process.stdout.write(pixels)
' | magick pgm:- -alpha copy -fill black -colorize 100 -quality 60 -define webp:alpha-quality=60 -define webp:method=6 grain-edge.webp
