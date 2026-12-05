import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { classifyQr } from '../../src/qr/classify'
import { decodeQr } from '../../src/qr/decode'

const A = 'otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example'
const B = 'otpauth://totp/Bank:bob?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Bank&digits=8'

function load(name: string): ImageData {
  const buf = readFileSync(join(import.meta.dirname, '..', 'fixtures', name))
  const w = buf.readUInt32BE(16)
  const h = buf.readUInt32BE(20)
  const idat: Buffer[] = []
  for (let p = 8; p < buf.length; ) {
    const len = buf.readUInt32BE(p)
    if (buf.toString('ascii', p + 4, p + 8) === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len))
    p += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const v = raw[Math.floor(i / w) * (w + 1) + 1 + (i % w)]
    data.set([v, v, v, 255], i * 4)
  }
  return { data, width: w, height: h, colorSpace: 'srgb' } as ImageData
}

describe('decodeQr', () => {
  it('finds two codes in one image', () => {
    expect(decodeQr(load('qr-two.png')).sort()).toEqual([A, B].sort())
  })

  it('reads a small code in a 2400 px image', () => {
    expect(decodeQr(load('qr-small-in-large.png'))).toEqual([A])
  })

  it('returns [] for a blank image', () => {
    const data = new Uint8ClampedArray(800 * 600 * 4).fill(255)
    expect(decodeQr({ data, width: 800, height: 600, colorSpace: 'srgb' } as ImageData)).toEqual([])
  })

  it('dedupes identical codes', () => {
    expect(decodeQr(load('qr-duplicate.png'))).toEqual([A])
  })

  it('stops at max', () => {
    expect(decodeQr(load('qr-two.png'), 1)).toHaveLength(1)
  })
})

describe('classifyQr', () => {
  it('classifies by scheme', () => {
    expect(classifyQr(A)).toBe('otpauth')
    expect(classifyQr('OTPAUTH://hotp/x?secret=AA')).toBe('otpauth')
    expect(classifyQr('otpauth-migration://offline?data=abc')).toBe('migration')
    expect(classifyQr('msauth://code/abc')).toBe('microsoft-app-only')
    expect(classifyQr('phonefactor://activate_account?code=1&url=https://x')).toBe('microsoft-app-only')
    expect(classifyQr('https://example.com')).toBe('other')
    expect(classifyQr('')).toBe('other')
  })
})
