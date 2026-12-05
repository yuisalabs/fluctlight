import { afterEach, expect, it, vi } from 'vitest'

const decodeQr = vi.fn()
vi.mock('../../src/qr/decode', () => ({ decodeQr: (...a: unknown[]) => decodeQr(...a) }))
const { scanLoop } = await import('../../src/ui/camera')

afterEach(() => vi.useRealTimers())

it('camera scans a 960 px frame every 200 ms in fast mode for up to 4 codes; Microsoft-only keeps going; a hit stops', () => {
  vi.useFakeTimers()
  const frame = { width: 960, height: 540 } as ImageData
  const grab = vi.fn(() => frame)
  const found = vi.fn()
  const microsoft = vi.fn()
  decodeQr.mockReturnValueOnce([]).mockReturnValueOnce(['msauth://x']).mockReturnValueOnce(['https://a.test', 'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP'])
  scanLoop(grab, { found, microsoft })
  vi.advanceTimersByTime(199)
  expect(decodeQr).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(grab).toHaveBeenCalledWith(960)
  expect(decodeQr).toHaveBeenLastCalledWith(frame, 4, { thorough: false })
  vi.advanceTimersByTime(200)
  expect(microsoft).toHaveBeenCalledTimes(1)
  expect(found).not.toHaveBeenCalled()
  vi.advanceTimersByTime(200)
  expect(found).toHaveBeenCalledWith(['otpauth://totp/a?secret=JBSWY3DPEHPK3PXP'])
  vi.advanceTimersByTime(1000)
  expect(decodeQr).toHaveBeenCalledTimes(3)
})

it('stop ends the loop and a frame that is not ready is skipped', () => {
  vi.useFakeTimers()
  decodeQr.mockReset()
  const stop = scanLoop(() => null, { found: () => {}, microsoft: () => {} })
  vi.advanceTimersByTime(400)
  expect(decodeQr).not.toHaveBeenCalled()
  stop()
})
