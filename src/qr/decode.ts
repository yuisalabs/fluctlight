import jsQR from 'jsqr'

const LONG_SIDE = 2000
const SCALES = [1, 0.5, 0.25]

type Img = { data: Uint8ClampedArray; width: number; height: number }

function resample(src: Img, w: number, h: number): Img {
  if (w === src.width && h === src.height) return src
  const out = new Uint8ClampedArray(w * h * 4)
  const sx = src.width / w
  const sy = src.height / h
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.min(src.height, Math.ceil((y + 1) * sy)))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx)
      const x1 = Math.max(x0 + 1, Math.min(src.width, Math.ceil((x + 1) * sx)))
      let r = 0, g = 0, b = 0, a = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; a += src.data[i + 3]
        }
      }
      const n = (y1 - y0) * (x1 - x0)
      const o = (y * w + x) * 4
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n
    }
  }
  return { data: out, width: w, height: h }
}

function crop(src: Img, x: number, y: number, w: number, h: number): Img {
  const out = new Uint8ClampedArray(w * h * 4)
  for (let r = 0; r < h; r++) {
    const from = ((y + r) * src.width + x) * 4
    out.set(src.data.subarray(from, from + w * 4), r * w * 4)
  }
  return { data: out, width: w, height: h }
}

function whiteOut(img: Img, loc: { [k: string]: { x: number; y: number } }) {
  const xs = Object.values(loc).map((p) => p.x)
  const ys = Object.values(loc).map((p) => p.y)
  const m = 4
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - m), x1 = Math.min(img.width, Math.ceil(Math.max(...xs)) + m)
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - m), y1 = Math.min(img.height, Math.ceil(Math.max(...ys)) + m)
  for (let y = y0; y < y1; y++) img.data.fill(255, (y * img.width + x0) * 4, (y * img.width + x1) * 4)
}

// Yields between passes so a caller can hand control back to the UI.
function* scan(img: Img, found: Set<string>, max: number, thorough: boolean): Generator<void> {
  const read = (i: Img) => {
    const hit = jsQR(i.data, i.width, i.height)
    if (hit && hit.data) found.add(hit.data)
  }
  // Blank each hit out of a copy so the next pass can see the remaining codes.
  // Spelled out: a browser ImageData keeps width and height on its prototype, so spreading it would drop them.
  const work = { width: img.width, height: img.height, data: img.data.slice() }
  for (let i = 0; i < max * 2 && found.size < max; i++) {
    const hit = jsQR(work.data, work.width, work.height)
    if (!hit || !hit.data || found.has(hit.data)) break
    found.add(hit.data)
    whiteOut(work, hit.location)
  }
  if (!thorough) return
  yield
  // Square tiles (short side, then half of it) at half-tile stride: a code cut by one boundary sits whole in another.
  for (const f of [1, 0.5]) {
    const t = Math.floor(Math.min(img.width, img.height) * f)
    if (t < 40) continue
    const st = Math.floor(t / 2)
    for (let y = 0; y + t <= img.height && found.size < max; y += st) {
      for (let x = 0; x + t <= img.width && found.size < max; x += st) {
        if (f === 1 && x === 0 && y === 0 && t === img.width && t === img.height) continue
        read(crop(img, x, y, t, t))
        yield
      }
    }
  }
}

function* passes(image: ImageData, max: number, thorough: boolean, found: Set<string>): Generator<void> {
  const long = Math.max(image.width, image.height)
  const base = long > LONG_SIDE ? LONG_SIDE / long : 1
  for (const s of SCALES) {
    const k = base * s
    const w = Math.max(1, Math.round(image.width * k))
    const h = Math.max(1, Math.round(image.height * k))
    if (Math.min(w, h) < 21) break
    yield* scan(resample(image, w, h), found, max, thorough)
    if (found.size || !thorough) break
    yield
  }
}

// fast (camera): one pass over the capped image; thorough (files, screenshots): tiles and smaller retries.
export function decodeQr(image: ImageData, max = 10, { thorough = true } = {}): string[] {
  const found = new Set<string>()
  for (const _ of passes(image, max, thorough, found));
  return [...found].slice(0, max)
}

// Same result as decodeQr, but awaits pause() between passes so a page stays responsive during a thorough scan.
export async function decodeQrYielding(image: ImageData, max = 10, pause = () => new Promise<void>((r) => setTimeout(r, 0))): Promise<string[]> {
  const found = new Set<string>()
  for (const _ of passes(image, max, true, found)) await pause()
  return [...found].slice(0, max)
}
