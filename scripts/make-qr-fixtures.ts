import qrcode from 'qrcode-generator'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const dir = join(import.meta.dirname, '..', 'tests', 'fixtures')
mkdirSync(dir, { recursive: true })

type Placement = { text: string; x: number; y: number; size: number }

function crc32(buf: Uint8Array) {
  let c = ~0
  for (const b of buf) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type: string, body: Uint8Array) {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'ascii')
  out.set(body, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

// 8-bit greyscale, filter 0: small and trivial for the test reader to inflate.
function png(w: number, h: number, pixels: Uint8Array) {
  const raw = Buffer.alloc((w + 1) * h)
  for (let y = 0; y < h; y++) raw.set(pixels.subarray(y * w, (y + 1) * w), y * (w + 1) + 1)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ])
}

function image(name: string, w: number, h: number, codes: Placement[]) {
  const px = new Uint8Array(w * h).fill(255)
  for (const c of codes) {
    const qr = qrcode(0, 'M')
    qr.addData(c.text)
    qr.make()
    const n = qr.getModuleCount()
    const quiet = 4
    const cell = c.size / (n + 2 * quiet)
    for (let y = 0; y < c.size; y++) {
      for (let x = 0; x < c.size; x++) {
        const mx = Math.floor(x / cell) - quiet
        const my = Math.floor(y / cell) - quiet
        if (mx >= 0 && my >= 0 && mx < n && my < n && qr.isDark(my, mx)) px[(c.y + y) * w + c.x + x] = 0
      }
    }
  }
  writeFileSync(join(dir, name), png(w, h, px))
}

const A = 'otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example'
const B = 'otpauth://totp/Bank:bob?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Bank&digits=8'

image('qr-two.png', 900, 450, [{ text: A, x: 20, y: 35, size: 380 }, { text: B, x: 500, y: 35, size: 380 }])
image('qr-small-in-large.png', 2400, 2400, [{ text: A, x: 1500, y: 700, size: 330 }])
image('qr-duplicate.png', 900, 450, [{ text: A, x: 20, y: 35, size: 380 }, { text: A, x: 500, y: 35, size: 380 }])
