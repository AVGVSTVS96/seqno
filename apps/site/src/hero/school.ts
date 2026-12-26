export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface Colors {
  readonly field: string
  readonly bullet: string
  readonly ink: string
  readonly line: number
}

export interface Slot {
  readonly x: number
  readonly y: number
  readonly row: number
  readonly depth: number
  readonly parent: number
  readonly bar: number
  readonly tone: "bullet" | "ink"
  readonly hold?: number
}

interface Bullet {
  hx: number
  hy: number
  row: number
  parent: number
  depth: number
  bar: number
  hold: number
  tone: "bullet" | "ink"
  readonly r: number
  x: number
  y: number
  vx: number
  vy: number
  e: number
  ta: number
  tw: number
  len: number
  reach: number
}

export const GRID = 24
const SEED = 7
const TAU = Math.PI * 2
const SWIM = 34
const WAKE = 150
const FLEE = 110
const FLEE_ACCEL = 2600
const CALM = 1.4
const HOME_SPEED = 220
const GAIN = 4
const STEER = 6
const TAIL_STIFFNESS = 140
const TAIL_DAMPING = 9
const MAX_SPEED = 620
const STARTLE = 240
const STARTLE_SPEED = 560
const INK_SHARE = 0.12

function random(seed: number) {
  let s = seed >>> 0

  return () => {
    s = (s + 0x6d_2b_79_f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const wrap = (a: number) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI
const smooth = (e: number) => e * e * (3 - 2 * e)

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function outlineShape(rand: () => number) {
  const rows = 3 + Math.floor(rand() * 4)
  const depths = [0]

  for (let i = 1; i < rows; i++) {
    const prev = depths[i - 1] ?? 0
    const r = rand()
    depths.push(r < 0.45 ? Math.min(prev + 1, 2) : r < 0.8 ? prev : Math.max(prev - 1, 0))
  }

  return depths.map((depth) => ({ depth, width: 3 + Math.floor(rand() * 5) }))
}

function placeOutlines(width: number, height: number, avoid: readonly Box[], rand: () => number) {
  const count = Math.min(12, Math.max(4, Math.floor((width * height) / 130_000)))
  const cols = Math.floor(width / GRID)
  const rows = Math.floor(height / GRID)
  const taken: Box[] = []
  const outlines: Array<{ gx: number; gy: number; shape: ReturnType<typeof outlineShape> }> = []

  for (let tries = 0; tries < 800 && outlines.length < count; tries++) {
    const shape = outlineShape(rand)
    const w = Math.max(...shape.map((r) => r.depth + r.width + 1))
    const h = shape.length
    const gx = 1 + Math.floor(rand() * Math.max(1, cols - w - 2))
    const gy = 2 + Math.floor(rand() * Math.max(1, rows - h - 3))
    const box = { x: (gx - 1) * GRID, y: (gy - 1) * GRID, w: (w + 2) * GRID, h: (h + 2) * GRID }

    if (box.x + box.w > width || box.y + box.h > height) {
      continue
    }

    if (taken.some((t) => overlaps(t, box)) || avoid.some((a) => overlaps(a, box))) {
      continue
    }

    taken.push(box)
    outlines.push({ gx, gy, shape })
  }

  return outlines
}

const flow = (x: number, y: number, t: number) =>
  (Math.sin(x * 0.0041 + t * 0.31) +
    Math.cos(y * 0.0052 - t * 0.23) +
    Math.sin((x + y) * 0.0029 + t * 0.17)) *
  Math.PI *
  0.9

const settledness = (b: Bullet) =>
  Math.max(0, 1 - Math.hypot(b.x - b.hx, b.y - b.hy) / 18) * (1 - b.e)

interface Temper {
  readonly zoom?: number
  readonly calm?: number
  readonly home?: number
  readonly bounds?: () => Box
}

export function createSchool(canvas: HTMLCanvasElement, temper: Temper = {}) {
  const { zoom = 1, calm = CALM, home = HOME_SPEED } = temper
  const top = Math.max(MAX_SPEED, home)
  const ctx = canvas.getContext("2d")
  const pointer = { x: -1e4, y: -1e4, vx: 0, vy: 0, inside: false, moved: false }
  let colors: Colors = { field: "#F8AA6D", bullet: "#FFF8ED", ink: "#25170D", line: 0.5 }
  let width = 0
  let height = 0
  let dpr = 1
  let time = 0
  let bullets: Bullet[] = []
  let all: Box = { x: 0, y: 0, w: 0, h: 0 }
  let pen = all

  function measure() {
    const rect = canvas.getBoundingClientRect()
    width = rect.width / zoom
    height = rect.height / zoom
    dpr = Math.min(globalThis.devicePixelRatio || 1, 2) * zoom
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    all = { x: 0, y: 0, w: width, h: height }
    pen = temper.bounds?.() ?? all
  }

  function settle() {
    for (let i = 0; i < 90; i++) {
      step(1 / 60)
    }
  }

  function arrange(slots: ReadonlyArray<Slot | null>) {
    const rand = random(11 + bullets.length)
    pen = temper.bounds?.() ?? all

    for (const [i, slot] of slots.entries()) {
      const known = bullets[i]

      const bullet: Bullet = known ?? {
        hx: pen.x + pen.w / 2,
        hy: pen.y + pen.h / 2,
        row: 0,
        parent: -1,
        depth: 0,
        bar: 0,
        hold: 1,
        tone: slot?.tone ?? "bullet",
        r: 3 + rand() * 0.8,
        x: pen.x + rand() * pen.w,
        y: pen.y + rand() * pen.h,
        vx: 0,
        vy: 0,
        e: 1,
        ta: (rand() - 0.5) * 2,
        tw: 0,
        len: 0,
        reach: 0,
      }

      bullets[i] = bullet
      bullet.parent = slot?.parent ?? -1
      bullet.hold = slot ? (slot.hold ?? 0) : 1

      if (slot) {
        Object.assign(bullet, {
          hx: slot.x,
          hy: slot.y,
          row: slot.row,
          depth: slot.depth,
          bar: slot.bar,
          tone: slot.tone,
        })
      }
    }

    for (const gone of bullets.slice(slots.length)) {
      gone.parent = -1
      gone.hold = 1
    }
  }

  function rest() {
    for (const b of bullets) {
      if (b.hold === 0) {
        Object.assign(b, { x: b.hx, y: b.hy, vx: 0, vy: 0, e: 0, ta: 0, tw: 0 })
      }
    }

    settle()
  }

  function build(avoid: readonly Box[], scattered: boolean) {
    const rand = random(SEED)
    measure()
    bullets = []
    const spread = () => 90 + rand() * 210

    for (const outline of placeOutlines(width, height, avoid, rand)) {
      const stack: number[] = []

      for (const [i, row] of outline.shape.entries()) {
        while (stack.length && (bullets[stack.at(-1) ?? 0]?.depth ?? 0) >= row.depth) {
          stack.pop()
        }

        const parent = stack.at(-1) ?? -1
        stack.push(bullets.length)
        const hx = (outline.gx + row.depth) * GRID + GRID / 2
        const hy = (outline.gy + i) * GRID + GRID / 2
        const a = rand() * TAU
        const d = spread()

        const loose = {
          x: Math.min(width - GRID, Math.max(GRID, hx + Math.cos(a) * d)),
          y: Math.min(height - GRID, Math.max(GRID, hy + Math.sin(a) * d)),
          vx: (rand() - 0.5) * 60,
          vy: (rand() - 0.5) * 60,
          e: 1,
          ta: (rand() - 0.5) * 2,
        }

        bullets.push({
          hx,
          hy,
          row: i,
          depth: row.depth,
          parent,
          bar: row.width * GRID - GRID / 2,
          hold: 0,
          ...(scattered ? loose : { x: hx, y: hy, vx: 0, vy: 0, e: 0, ta: 0 }),
          tw: 0,
          len: 0,
          reach: 0,
          r: 3 + rand() * 0.8,
          tone: rand() < INK_SHARE ? "ink" : "bullet",
        })
      }
    }

    if (!scattered) {
      settle()
    }
  }

  function step(dt: number) {
    time += dt

    if (!pointer.moved) {
      pointer.vx = 0
      pointer.vy = 0
    }

    pointer.moved = false
    const moving = pointer.inside && Math.hypot(pointer.vx, pointer.vy) > 40
    const decay = Math.exp(-dt / calm)

    for (const b of bullets) {
      const dx = b.x - pointer.x
      const dy = b.y - pointer.y
      const d = Math.hypot(dx, dy) || 1

      if (moving && d < WAKE) {
        b.e = Math.max(b.e, 1 - (d / WAKE) * 0.4)
      }

      b.e = Math.max(b.hold, b.e * decay)
      const w = smooth(b.e)
      const hx = b.hx - b.x
      const hy = b.hy - b.y
      const hd = Math.hypot(hx, hy) || 1
      const want = Math.min(home, hd * GAIN)
      let ax = ((hx / hd) * want - b.vx) * STEER * (1 - w)
      let ay = ((hy / hd) * want - b.vy) * STEER * (1 - w)

      if (w > 0.001) {
        const angle = flow(b.x, b.y, time)
        let tx = Math.cos(angle) * SWIM
        let ty = Math.sin(angle) * SWIM
        let n = 0
        let avx = 0
        let avy = 0
        let sx = 0
        let sy = 0

        for (const q of bullets) {
          if (q === b || q.e < 0.2) {
            continue
          }

          const qx = q.x - b.x
          const qy = q.y - b.y
          const dd = qx * qx + qy * qy

          if (dd > 3136) {
            continue
          }

          n++
          avx += q.vx
          avy += q.vy

          if (dd < 196) {
            sx -= qx / (dd + 1)
            sy -= qy / (dd + 1)
          }
        }

        if (n) {
          tx = tx * 0.6 + (avx / n) * 0.4
          ty = ty * 0.6 + (avy / n) * 0.4
        }

        ax += ((tx - b.vx) * 1.8 + sx * 900) * w
        ay += ((ty - b.vy) * 1.8 + sy * 900) * w

        const tethered = b.hold > 0 && b.hold < 1
        const m = tethered ? -GRID : 2 * GRID
        const { x: left, y: ceiling, w: across, h: down } = b.hold === 1 ? pen : all

        if (b.x < left + m) {
          ax += (left + m - b.x) * 6 * w
        }

        if (b.x > left + across - m) {
          ax -= (b.x - left - across + m) * 6 * w
        }

        if (b.y < ceiling + m) {
          ay += (ceiling + m - b.y) * 6 * w
        }

        if (b.y > ceiling + down - m) {
          ay -= (b.y - ceiling - down + m) * 6 * w
        }
      }

      if (moving && d < FLEE) {
        const f = FLEE_ACCEL * (1 - d / FLEE) ** 2
        ax += (dx / d) * f
        ay += (dy / d) * f
      }

      b.vx += ax * dt
      b.vy += ay * dt
      const speed = Math.hypot(b.vx, b.vy)

      if (speed > top) {
        b.vx *= top / speed
        b.vy *= top / speed
      }

      b.x += b.vx * dt
      b.y += b.vy * dt
      const target = Math.atan2(-b.vx, 70 - b.vy)
      b.tw += (TAIL_STIFFNESS * wrap(target - b.ta) - TAIL_DAMPING * b.tw) * dt
      b.ta = wrap(b.ta + b.tw * dt)
    }

    for (const b of bullets) {
      if (settledness(b) <= 0.6) {
        continue
      }

      for (let p = b.parent; p >= 0;) {
        const up = bullets[p]

        if (!up) {
          break
        }

        up.reach = Math.max(up.reach, b.row - up.row)
        p = up.parent
      }
    }

    let restless = false

    for (const b of bullets) {
      const s = settledness(b)
      const loose = 12 + Math.min(12, Math.hypot(b.vx, b.vy) * 0.04)
      const guide = b.reach ? b.reach * GRID + 8 : 0
      const len = loose * (1 - s) + guide * s
      b.len += (len - b.len) * (1 - Math.exp(-dt * 9))
      b.reach = 0
      restless ||=
        b.e > 0.002 ||
        Math.abs(b.vx) + Math.abs(b.vy) > 0.5 ||
        Math.abs(b.x - b.hx) + Math.abs(b.y - b.hy) > 0.05 ||
        Math.abs(b.tw) > 0.01 ||
        Math.abs(len - b.len) > 0.05
    }

    return !restless
  }

  function draw() {
    if (!ctx) {
      return
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.lineCap = "round"

    for (const b of bullets) {
      const s = settledness(b)
      const tone = colors[b.tone]

      if (s > 0.01 && b.bar > 0) {
        const bw = b.bar * Math.min(1, s * 1.15)
        ctx.globalAlpha = s
        ctx.fillStyle = colors.field
        ctx.fillRect(b.x + 9, b.y - 3.5, bw + 4, 7)
        ctx.globalAlpha = colors.line * s
        ctx.fillStyle = tone
        ctx.beginPath()
        ctx.roundRect(b.x + 11, b.y - 1.5, bw, 3, 1.5)
        ctx.fill()
      }

      const from = b.r + 3.5

      if (b.len > from + 1) {
        const ux = Math.sin(b.ta)
        const uy = Math.cos(b.ta)
        ctx.beginPath()
        ctx.moveTo(b.x + ux * from, b.y + uy * from)
        ctx.lineTo(b.x + ux * b.len, b.y + uy * b.len)
        ctx.globalAlpha = s
        ctx.strokeStyle = colors.field
        ctx.lineWidth = 5
        ctx.stroke()
        ctx.globalAlpha = colors.line * 1.1
        ctx.strokeStyle = tone
        ctx.lineWidth = 1
        ctx.stroke()
      }

      const stretch = 1 + Math.min(0.45, Math.hypot(b.vx, b.vy) / 900)
      ctx.globalAlpha = b.tone === "ink" ? 0.92 : 0.96
      ctx.fillStyle = tone
      ctx.beginPath()
      ctx.ellipse(b.x, b.y, b.r * stretch, b.r / Math.sqrt(stretch), Math.atan2(b.vy, b.vx), 0, TAU)
      ctx.fill()
    }

    ctx.globalAlpha = 1
  }

  function order() {
    if (!bullets.length) {
      return 1
    }

    let sum = 0

    for (const b of bullets) {
      sum += settledness(b)
    }

    return sum / bullets.length
  }

  function move(x: number, y: number, vx: number, vy: number) {
    Object.assign(pointer, {
      x: x / zoom,
      y: y / zoom,
      vx: vx / zoom,
      vy: vy / zoom,
      inside: true,
      moved: true,
    })
  }

  function startle(x: number, y: number) {
    for (const b of bullets) {
      const dx = b.x - x / zoom
      const dy = b.y - y / zoom
      const d = Math.hypot(dx, dy) || 1

      if (d < STARTLE) {
        const push = STARTLE_SPEED * (1 - d / STARTLE)
        b.e = 1
        b.vx += (dx / d) * push
        b.vy += (dy / d) * push
      }
    }
  }

  return {
    build,
    measure,
    arrange,
    rest,
    startle,
    step,
    draw,
    order,
    move,
    leave: () => void (pointer.inside = false),
    paint(next: Colors) {
      colors = next
      draw()
    },
  }
}

export type School = ReturnType<typeof createSchool>

interface RunOptions {
  readonly build: (first: boolean) => void
  readonly colors: () => Colors
  readonly onFrame?: (order: number) => void
  readonly still: boolean
}

export function run(
  canvas: HTMLCanvasElement,
  element: HTMLElement,
  school: School,
  options: RunOptions,
) {
  const scheme = matchMedia("(prefers-color-scheme: dark)")
  let frame = 0
  let last = 0
  let onScreen = true
  let previous: { x: number; y: number; t: number } | null = null

  const show = () => {
    school.draw()
    options.onFrame?.(school.order())
  }

  const tick = (now: number) => {
    const rested = school.step(Math.min((now - (last || now)) / 1000, 1 / 30))
    last = now
    show()
    frame = rested ? 0 : requestAnimationFrame(tick)
  }

  const wake = () => {
    if (options.still) {
      school.rest()
      show()

      return
    }

    if (frame || document.hidden || !onScreen) {
      return
    }

    last = 0
    frame = requestAnimationFrame(tick)
  }

  const sleep = () => {
    cancelAnimationFrame(frame)
    frame = 0
  }

  const at = (event: PointerEvent) => {
    const r = canvas.getBoundingClientRect()

    return { x: event.clientX - r.left, y: event.clientY - r.top }
  }

  const onMove = (event: PointerEvent) => {
    if (options.still) {
      return
    }

    const { x, y } = at(event)
    const dt = previous ? Math.max((event.timeStamp - previous.t) / 1000, 1 / 240) : 1
    school.move(x, y, previous ? (x - previous.x) / dt : 0, previous ? (y - previous.y) / dt : 0)
    previous = { x, y, t: event.timeStamp }
    wake()
  }

  const onDown = (event: PointerEvent) => {
    if (
      options.still ||
      (event.target instanceof Element && event.target.closest("a, button, input"))
    ) {
      return
    }

    const { x, y } = at(event)
    school.startle(x, y)
    wake()
  }

  const onLeave = () => {
    school.leave()
    previous = null
  }

  const onVisibility = () => {
    if (document.hidden) {
      sleep()
    } else {
      wake()
    }
  }

  const onScheme = () => {
    school.paint(options.colors())
  }

  school.paint(options.colors())
  options.build(true)
  show()
  wake()

  let observed = false

  const resize = new ResizeObserver(() => {
    if (observed) {
      options.build(false)
      show()
      wake()
    }

    observed = true
  })

  const seen = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? true

    if (onScreen) {
      wake()
    } else {
      sleep()
    }
  })

  resize.observe(canvas)
  seen.observe(canvas)
  element.addEventListener("pointermove", onMove)
  element.addEventListener("pointerdown", onDown)
  element.addEventListener("pointerleave", onLeave)
  document.addEventListener("visibilitychange", onVisibility)
  scheme.addEventListener("change", onScheme)

  const stop = () => {
    sleep()
    resize.disconnect()
    seen.disconnect()
    element.removeEventListener("pointermove", onMove)
    element.removeEventListener("pointerdown", onDown)
    element.removeEventListener("pointerleave", onLeave)
    document.removeEventListener("visibilitychange", onVisibility)
    scheme.removeEventListener("change", onScheme)
  }

  return { stop, wake }
}

export function colorsOf(element: HTMLElement): Colors {
  const style = getComputedStyle(element)
  const read = (name: string) => style.getPropertyValue(name).trim()

  return {
    field: read("--field"),
    bullet: read("--bullet"),
    ink: read("--field-ink"),
    line: Number(read("--line-opacity")),
  }
}
