import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { CLOCK_SOURCES, clockOffset } from '../../src/background/clock'
import { setSettings } from '../../src/settings'

const T0 = 1_800_000_000_000
const H = 3_600_000
let fake: ReturnType<typeof installChromeFake>
let skew = 0
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  expect(init?.signal).toBeInstanceOf(AbortSignal)
  const s = (Date.now() + skew) / 1000
  if (url.includes('cloudflare')) return new Response(`fl=1\nts=${s.toFixed(3)}\nvisit_scheme=https\n`)
  if (url.includes('akamai')) return new Response(String(Math.floor(s)))
  return new Response(JSON.stringify({ batchcomplete: '', curtimestamp: new Date(s * 1000).toISOString().replace(/\.\d+Z$/, 'Z') }))
})

beforeEach(() => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  skew = 0
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('uses three independent HTTPS sources', () => {
  expect(CLOCK_SOURCES.map((s) => new URL(s.url).protocol)).toEqual(['https:', 'https:', 'https:'])
  expect(new Set(CLOCK_SOURCES.map((s) => new URL(s.url).hostname.split('.').slice(-2).join('.'))).size).toBe(3)
})

it('makes no requests and ignores any stored measurement when the setting is off', async () => {
  skew = 60_000
  await clockOffset()
  await setSettings({ clockCorrection: false })
  expect(await clockOffset()).toBe(0)
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('applies a measured offset and reuses it for 5 minutes', async () => {
  skew = 60_000
  expect(await clockOffset()).toBe(60_000)
  expect(fetchMock).toHaveBeenCalledTimes(3)
  vi.setSystemTime(T0 + 5 * 60_000 - 1)
  expect(await clockOffset()).toBe(60_000)
  expect(fetchMock).toHaveBeenCalledTimes(3)
  vi.setSystemTime(T0 + 5 * 60_000)
  await clockOffset()
  expect(fetchMock).toHaveBeenCalledTimes(6)
})

it('reuses a fine clock for 6 hours', async () => {
  expect(await clockOffset()).toBe(0)
  vi.setSystemTime(T0 + 6 * H - 1)
  await clockOffset()
  expect(fetchMock).toHaveBeenCalledTimes(3)
  vi.setSystemTime(T0 + 6 * H)
  await clockOffset()
  expect(fetchMock).toHaveBeenCalledTimes(6)
})

it('failed measurements use the device clock and retry after 5 minutes', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  skew = 60_000
  expect(await clockOffset()).toBe(0)
  vi.setSystemTime(T0 + 5 * 60_000)
  expect(await clockOffset()).toBe(60_000)
})

it('ignores future-dated measurements', async () => {
  fake.session.set('clock', { at: T0 + 1000, offsetMs: 99_000, fine: false })
  expect(await clockOffset()).toBe(0)
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('runs one measurement at a time', async () => {
  const [a, b] = await Promise.all([clockOffset(), clockOffset()])
  expect([a, b]).toEqual([0, 0])
  expect(fetchMock).toHaveBeenCalledTimes(3)
})
