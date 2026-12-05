import { describe, expect, it } from 'vitest'
import { AccountEditError, addDrafts, editAccount, purgeExpired, restore, setGroup, setPinned, trash } from '../../src/accounts/ops'
import { filterAccounts, sortForList } from '../../src/accounts/search'
import type { AccountDraft } from '../../src/otp/account'

const draft = (secret: number[], over: Partial<AccountDraft> = {}): AccountDraft => ({
  kind: 'totp', issuer: ' GitHub ', name: 'me', secret: new Uint8Array(secret), hash: 'SHA-1', digits: 6, period: 30, ...over,
})
const DAY = 86_400_000
const seed = (...s: number[][]) => addDrafts([], s.map((x) => draft(x)), 1).list

describe('addDrafts', () => {
  it('trims, fills defaults and skips duplicates in vault and batch', () => {
    const r = addDrafts(seed([1]), [draft([1]), draft([2]), draft([2]), draft([2], { kind: 'hotp', counter: 0 })], 5)
    expect(r.duplicates).toBe(2)
    expect(r.added).toHaveLength(2)
    expect(r.added[0]).toMatchObject({ issuer: 'GitHub', pinned: false, note: '', sites: [], createdAt: 5 })
    expect(r.list).toHaveLength(3)
  })
  it('ignores trashed accounts when checking duplicates', () => {
    const base = seed([1])
    const t = trash(base, [base[0].id], 2)
    expect(addDrafts(t, [draft([1])], 3).duplicates).toBe(0)
  })
})

describe('editAccount', () => {
  it('trims and updates only the target', () => {
    const l = seed([1], [2])
    const out = editAccount(l, l[0].id, { issuer: ' X ', group: '  g ', pinned: true }, 9)
    expect(out[0]).toMatchObject({ issuer: 'X', group: 'g', pinned: true, updatedAt: 9 })
    expect(out[1]).toBe(l[1])
  })
  it.each([
    [{ digits: 5 }, 'digits'], [{ digits: 11 }, 'digits'], [{ period: 0 }, 'period'], [{ period: 3601 }, 'period'],
    [{ counter: -1 }, 'counter'], [{ digits: 6.5 }, 'digits'], [{ group: 'x'.repeat(65) }, 'group'],
  ])('rejects %j', (patch, field) => {
    const l = seed([1])
    expect(() => editAccount(l, l[0].id, patch, 1)).toThrow(expect.objectContaining({ name: 'AccountEditError', field }))
  })
  it('counts group length in code points and clears empty groups', () => {
    const l = seed([1])
    expect(editAccount(l, l[0].id, { group: '\u{1F600}'.repeat(64) }, 1)[0].group).toBeDefined()
    expect(editAccount(l, l[0].id, { group: '   ' }, 1)[0].group).toBeUndefined()
  })
})

describe('trash, restore, purge', () => {
  it('trashes, restores, and refuses when an active duplicate exists', () => {
    const l = seed([1])
    const t = trash(l, [l[0].id], 10)
    expect(t[0].trashedAt).toBe(10)
    const dup = addDrafts(t, [draft([1])], 11).list
    const r = restore(dup, [t[0].id], 12)
    expect(r.refused).toEqual([t[0].id])
    expect(r.list).toEqual(dup)
    const ok = restore(t, [t[0].id], 12)
    expect(ok.refused).toEqual([])
    expect('trashedAt' in ok.list[0]).toBe(false)
  })
  it('refuses the second of two trashed duplicates restored together', () => {
    const [a] = seed([1])
    const both = trash([a, { ...a, id: 'b' }], [a.id, 'b'], 1)
    expect(restore(both, [a.id, 'b'], 2).refused).toEqual(['b'])
  })
  it('purges after 30 days', () => {
    const [a, b] = seed([1], [2])
    const t = trash([a, b], [a.id], 0)
    expect(purgeExpired(t, 30 * DAY - 1)).toHaveLength(2)
    expect(purgeExpired(t, 30 * DAY)).toEqual([b])
  })
})

describe('pin and group', () => {
  it('sets pinned and group on selected ids', () => {
    const l = seed([1], [2])
    expect(setPinned(l, [l[1].id], true, 7)[1]).toMatchObject({ pinned: true, updatedAt: 7 })
    const g = setGroup(l, [l[0].id], ' Work ', 7)
    expect(g[0].group).toBe('Work')
    expect(setGroup(g, [l[0].id], undefined, 8)[0].group).toBeUndefined()
    expect(() => setGroup(l, [l[0].id], 'x'.repeat(65), 7)).toThrow(AccountEditError)
  })
})

describe('search', () => {
  const l = addDrafts([], [
    draft([1], { issuer: 'GitHub', name: 'alice', group: 'Work', note: 'backup key' }),
    draft([2], { issuer: 'Gmail', name: 'bob' }),
    draft([3], { issuer: 'Amazon', name: 'carol' }),
  ], 1).list
  it('requires every term, case-insensitively, across fields', () => {
    expect(filterAccounts(l, 'GIT work').map((a) => a.name)).toEqual(['alice'])
    expect(filterAccounts(l, 'backup ALICE')).toHaveLength(1)
    expect(filterAccounts(l, 'g zzz')).toHaveLength(0)
    expect(filterAccounts(l, '  ')).toHaveLength(3)
  })
  it('never matches secrets, sites or trashed accounts', () => {
    const s = [{ ...l[0], secret: new TextEncoder().encode('JBSWY3DP'), sites: ['example.org'] }]
    expect(filterAccounts(s, 'example')).toHaveLength(0)
    expect(filterAccounts(s, 'jbsw')).toHaveLength(0)
    expect(filterAccounts(trash(l, [l[0].id], 2), 'github')).toHaveLength(0)
  })
  it('sorts by name without mutating, or keeps stored order', () => {
    expect(sortForList(l, true).map((a) => a.issuer)).toEqual(['Amazon', 'GitHub', 'Gmail'])
    expect(sortForList(l, false)).toEqual(l)
    expect(l[0].issuer).toBe('GitHub')
  })
})
