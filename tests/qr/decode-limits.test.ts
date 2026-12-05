import jsQR from 'jsqr'
import { describe, expect, it, vi } from 'vitest'
import { decodeQr } from '../../src/qr/decode'

vi.mock('jsqr', async (orig) => ({ default: vi.fn(((await orig()) as { default: (...a: never[]) => unknown }).default) }))

const blank = (w: number, h: number) =>
  ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h, colorSpace: 'srgb' }) as ImageData

describe('decodeQr effort', () => {
  it('fast mode does a single pass on a blank camera frame', () => {
    vi.mocked(jsQR).mockClear()
    expect(decodeQr(blank(960, 540), 4, { thorough: false })).toEqual([])
    expect(jsQR).toHaveBeenCalledTimes(1)
  })

  it('thorough mode retries tiles and smaller copies', () => {
    vi.mocked(jsQR).mockClear()
    decodeQr(blank(960, 540))
    expect(vi.mocked(jsQR).mock.calls.length).toBeGreaterThan(10)
  })

  it('terminates when a hit repeats without being blanked out', () => {
    const nan = { x: NaN, y: NaN }
    const hit = { data: 'same', location: { topLeftCorner: nan, topRightCorner: nan, bottomLeftCorner: nan, bottomRightCorner: nan } }
    vi.mocked(jsQR).mockClear()
    vi.mocked(jsQR).mockReturnValue(hit as never)
    expect(decodeQr(blank(100, 100), 10, { thorough: false })).toEqual(['same'])
    expect(jsQR).toHaveBeenCalledTimes(2)
    vi.mocked(jsQR).mockRestore()
  })
})
