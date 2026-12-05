import { beforeEach, expect, it } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { filledHosts, hostUsage, readHistory, recordUse, trustSite, trustedFor } from '../../src/background/history'

let fake: ReturnType<typeof installChromeFake>
beforeEach(() => {
  fake = installChromeFake()
})

it('counts fills and copies per host and account', async () => {
  await recordUse('a', 'https://app.example.com/login', 'fill', 1)
  await recordUse('a', 'https://app.example.com/other', 'fill', 2)
  await recordUse('b', 'https://app.example.com/', 'copy', 3)
  await recordUse('a', 'https://example.org/', 'fill', 4)
  await recordUse('a', 'chrome://settings', 'fill', 5)
  const h = await readHistory()
  expect(hostUsage(h, 'https://app.example.com/x')).toEqual({ fills: { a: 2 }, copies: { b: 1 } })
  expect(hostUsage(h, 'https://unknown.test/')).toEqual({ fills: {}, copies: {} })
  expect(filledHosts(h, 'a').sort()).toEqual(['app.example.com', 'example.org'])
  expect(filledHosts(h, 'b')).toEqual([])
  expect(fake.session.has('usage')).toBe(true)
  expect(fake.local.size).toBe(0)
})

it('keeps at most 500 hosts, dropping the least recently used', async () => {
  for (let i = 0; i < 501; i++) await recordUse('a', `https://h${i}.test/`, 'copy', i === 0 ? 10_000 : i)
  const hosts = Object.keys((await readHistory()).hosts)
  expect(hosts).toHaveLength(500)
  expect(hosts).toContain('h0.test')
  expect(hosts).not.toContain('h1.test')
})

it('trust is per registrable domain, capped at 20 accounts and 500 domains, and counts as a fill', async () => {
  await trustSite('a', 'https://login.examp1e.com/', 1)
  let h = await readHistory()
  expect(trustedFor(h, 'a')).toEqual(['examp1e.com'])
  expect(hostUsage(h, 'https://login.examp1e.com/').fills).toEqual({ a: 1 })
  for (let i = 0; i < 21; i++) await trustSite(`x${i}`, 'https://examp1e.com/', 2 + i)
  h = await readHistory()
  expect(h.trust['examp1e.com'].ids).toHaveLength(20)
  expect(trustedFor(h, 'a')).toEqual([])
  for (let i = 0; i < 500; i++) await trustSite('z', `https://d${i}.test/`, 100 + i)
  expect(Object.keys((await readHistory()).trust)).toHaveLength(500)
  expect((await readHistory()).trust['examp1e.com']).toBeUndefined()
})
