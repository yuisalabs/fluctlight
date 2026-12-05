import { expect, it } from 'vitest'
import type { Account } from '../../src/otp/account'
import { accessOrigins, daysLeft, formatCode, remaining, sections } from '../../src/ui/list-logic'

const acc = (id: string, over: Partial<Account> = {}): Account => ({
  id,
  kind: 'totp',
  issuer: id,
  name: `${id}@mail.test`,
  secret: new Uint8Array([1]),
  hash: 'SHA-1',
  digits: 6,
  period: 30,
  note: '',
  pinned: false,
  sites: [],
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

it('code display groups 6 digits as 3+3 and 8 as 4+4', () => {
  expect(formatCode('123456')).toBe('123 456')
  expect(formatCode('12345678')).toBe('1234 5678')
  expect(formatCode('1234567890')).toBe('12345 67890')
  expect(formatCode('1234567')).toBe('1234567')
  expect(formatCode('BCDFG')).toBe('BCDFG')
})

it('countdown remaining = period - (now/1000 mod period)', () => {
  expect(remaining(30, 60_000)).toBe(30)
  expect(remaining(30, 89_900)).toBe(1)
  expect(remaining(60, 75_500)).toBe(45)
  // The list passes the device clock plus the measured offset.
  const offset = 10_000
  expect(remaining(30, 60_000 + offset)).toBe(20)
})

it('matches for current site appear first, then pinned, groups in stored order, ungrouped last', () => {
  const list = [
    acc('a'),
    acc('b', { group: 'Work' }),
    acc('c', { pinned: true }),
    acc('gh', { issuer: 'GitHub', sites: ['github.com'], pinned: true }),
    acc('d', { group: 'Home' }),
    acc('e', { group: 'Work' }),
    acc('t', { trashedAt: 1 }),
  ]
  const s = sections(list, '', [list[3]])
  expect(s.map((x) => [x.kind, x.title, x.accounts.map((a) => a.id)])).toEqual([
    ['matches', null, ['gh']],
    ['pinned', null, ['c']],
    ['group', 'Work', ['b', 'e']],
    ['group', 'Home', ['d']],
    ['all', null, ['a']],
  ])
})

it('search hides the matches section and filters every other section', () => {
  const list = [acc('alpha', { note: 'blue' }), acc('beta', { pinned: true, note: 'blue' }), acc('gamma')]
  const s = sections(list, 'BLUE', [list[2]])
  expect(s.map((x) => [x.kind, x.accounts.map((a) => a.id)])).toEqual([
    ['pinned', ['beta']],
    ['all', ['alpha']],
  ])
  expect(sections(list, 'nothing', [])).toEqual([])
})

it('days left in the trash never go below 0', () => {
  const day = 86_400_000
  expect(daysLeft(0, 0)).toBe(30)
  expect(daysLeft(0, day * 1.5)).toBe(29)
  expect(daysLeft(0, day * 40)).toBe(0)
})

it('site access asks for exactly the page origin, both schemes for loopback', () => {
  expect(accessOrigins('https://login.example.com/a?b')).toEqual(['https://login.example.com/*'])
  expect(accessOrigins('http://localhost:3000/x')).toEqual(['http://localhost/*', 'https://localhost/*'])
  expect(accessOrigins(null)).toBeNull()
  expect(accessOrigins('chrome://settings')).toBeNull()
})
