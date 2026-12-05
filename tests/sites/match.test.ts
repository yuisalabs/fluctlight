import { describe, expect, it } from 'vitest'
import type { Account } from '../../src/otp/account'
import { chipAccounts, chooseAccount, suggestions } from '../../src/sites/match'

let n = 0
const acc = (o: Partial<Account>): Account => ({
  id: `a${++n}`, kind: 'totp', issuer: '', name: '', secret: new Uint8Array(1), hash: 'SHA-1', digits: 6, period: 30,
  note: '', pinned: false, sites: [], createdAt: 0, updatedAt: 0, ...o,
})
const ids = (l: Account[]) => l.map((a) => a.id)

describe('chipAccounts', () => {
  it('uses only the most specific bound sites', () => {
    const parent = acc({ sites: ['example.com'] })
    const sub = acc({ sites: ['mail.example.com'] })
    expect(ids(chipAccounts([parent, sub], 'https://mail.example.com/').matches)).toEqual([sub.id])
    expect(ids(chipAccounts([parent, sub], 'https://www.example.com/').matches)).toEqual([parent.id])
  })
  it('measures specificity without the wildcard prefix', () => {
    const w = acc({ sites: ['*.example.com'] })
    const p = acc({ sites: ['example.com'] })
    const sub = acc({ sites: ['a.example.com'] })
    expect(ids(chipAccounts([w, p], 'https://example.com').matches).sort()).toEqual([w.id, p.id].sort())
    expect(ids(chipAccounts([w, sub], 'https://a.example.com').matches)).toEqual([sub.id])
  })
  it('does not match a look-alike suffix', () => {
    const a = acc({ sites: ['example.com'] })
    expect(chipAccounts([a], 'https://badexample.com').matches).toEqual([])
  })
  it('sorts pinned, then most recently used, then service name', () => {
    const s = ['example.com']
    const b = acc({ issuer: 'B', sites: s, lastUsedAt: 5 })
    const a = acc({ issuer: 'A', sites: s, lastUsedAt: 5 })
    const recent = acc({ issuer: 'Z', sites: s, lastUsedAt: 9 })
    const pin = acc({ issuer: 'Y', sites: s, pinned: true })
    expect(ids(chipAccounts([b, a, recent, pin], 'https://example.com').matches)).toEqual([pin.id, recent.id, a.id, b.id])
  })
  it('falls back to site-less accounts whose name contains the base name (3+ chars)', () => {
    const gh = acc({ issuer: 'GitHub' })
    const bound = acc({ issuer: 'GitHub', sites: ['other.com'] })
    const other = acc({ issuer: 'Slack' })
    expect(ids(chipAccounts([gh, bound, other], 'https://gist.github.com').matches)).toEqual([gh.id])
    expect(chipAccounts([acc({ issuer: 'ab' })], 'https://ab.com').matches).toEqual([])
  })
  it('omits other accounts when there are matches', () => {
    const a = acc({ sites: ['example.com'] })
    const o = acc({ issuer: 'Other' })
    expect(chipAccounts([a, o], 'https://example.com').others).toBeNull()
    expect(ids(chipAccounts([o], 'https://example.com').others ?? [])).toEqual([o.id])
  })
})

describe('suggestions', () => {
  it('orders bound, fills, name match, copies without duplicates and drops other-site accounts', () => {
    const bound = acc({ issuer: 'X', sites: ['example.com'] })
    const filled = acc({ issuer: 'F' })
    const named = acc({ issuer: 'Example Corp' })
    const copied = acc({ issuer: 'C' })
    const elsewhere = acc({ issuer: 'E', sites: ['else.org'] })
    const history = {
      fills: { [filled.id]: 2, [elsewhere.id]: 9, [bound.id]: 5 },
      copies: { [copied.id]: 1, [filled.id]: 3, [elsewhere.id]: 4 },
    }
    const out = suggestions([copied, elsewhere, named, filled, bound], 'https://example.com', history)
    expect(ids(out)).toEqual([bound.id, filled.id, named.id, copied.id])
  })
  it('lets a service name contained in the base name match', () => {
    const a = acc({ issuer: 'git' })
    expect(ids(suggestions([a], 'https://mygithub.com'))).toEqual([a.id])
  })
})

describe('chooseAccount', () => {
  const s = ['example.com']
  it('picks the only bound account', () => {
    const a = acc({ sites: s })
    expect(chooseAccount([a, acc({ issuer: 'example' })], 'https://example.com', {})).toBe(a)
  })
  it('picks the most filled of several, or none without history', () => {
    const a = acc({ sites: s })
    const b = acc({ sites: s })
    expect(chooseAccount([a, b], 'https://example.com', { [a.id]: 1, [b.id]: 3 })).toBe(b)
    expect(chooseAccount([a, b], 'https://example.com', {})).toBeNull()
  })
  it('never falls back to names or history when nothing is bound', () => {
    const a = acc({ issuer: 'Example' })
    expect(chooseAccount([a], 'https://example.com', { [a.id]: 5 })).toBeNull()
  })
})
