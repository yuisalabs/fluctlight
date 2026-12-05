import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const BG = [31, 41, 55]
const FG = [245, 247, 250]
const ACCENT = [56, 189, 148]

// Unit-square geometry shared by the SVG and the rasterizer.
const inRoundRect = (x: number, y: number) => {
  const r = 0.2
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0)
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0)
  return dx * dx + dy * dy <= r * r
}
const dist = (x: number, y: number) => Math.hypot(x - 0.5, y - 0.5)
const inRing = (x: number, y: number) => dist(x, y) >= 0.26 && dist(x, y) <= 0.36

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="26" fill="rgb(${BG})"/>
  <circle cx="64" cy="64" r="39.7" fill="none" stroke="rgb(${FG})" stroke-width="12.8"/>
  <circle cx="64" cy="64" r="12" fill="rgb(${ACCENT})"/>
</svg>
`
writeFileSync('public/icons/icon.svg', svg)

const pixel = (x: number, y: number): [number, number, number, number] => {
  if (!inRoundRect(x, y)) return [0, 0, 0, 0]
  if (dist(x, y) <= 0.094) return [...ACCENT, 255] as [number, number, number, number]
  if (inRing(x, y)) return [...FG, 255] as [number, number, number, number]
  return [...BG, 255] as [number, number, number, number]
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (b: Buffer) => {
  let c = 0xffffffff
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc(body), body.length + 4)
  return out
}

function png(size: number): Buffer {
  const ss = 4
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0]
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const [r, g, b, a] = pixel((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
          acc[0] += r * a; acc[1] += g * a; acc[2] += b * a; acc[3] += a
        }
      const o = py * (size * 4 + 1) + 1 + px * 4
      const a = acc[3]
      raw[o] = a ? acc[0] / a : 0
      raw[o + 1] = a ? acc[1] / a : 0
      raw[o + 2] = a ? acc[2] / a : 0
      raw[o + 3] = a / (ss * ss)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

for (const size of [16, 48, 128]) writeFileSync(`public/icons/${size}.png`, png(size))
