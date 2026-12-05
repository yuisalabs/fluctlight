import { describe, expect, it } from 'vitest'
import { backupFileName, BackupPasswordError, exportEncrypted } from '../../src/backup/encrypted'
import { importFile } from '../../src/import'
import type { Account } from '../../src/otp/account'
import { asker, asBytes, reasons } from '../import/helpers'

const LOW = { m: 64, t: 1, p: 1 }
const PW = 'backup password'
const base = { note: '', pinned: false, sites: [] as string[], createdAt: 1, updatedAt: 2 }
const accounts: Account[] = [
  { ...base, id: 'a', kind: 'totp', issuer: 'GitHub', name: 'me', secret: Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), hash: 'SHA-256', digits: 8, period: 60, group: 'Work', note: 'hi', pinned: true, sites: ['github.com'], lastUsedAt: 9 },
  { ...base, id: 'b', kind: 'hotp', issuer: 'Bank', name: 'x', secret: Uint8Array.of(9, 9, 9, 9), hash: 'SHA-1', digits: 6, period: 30, counter: 42 },
  { ...base, id: 'c', kind: 'steam', issuer: 'Steam', name: 's', secret: Uint8Array.of(7, 7, 7, 7), hash: 'SHA-1', digits: 6, period: 30 },
  { ...base, id: 'd', kind: 'totp', issuer: 'Gone', name: 'g', secret: Uint8Array.of(5, 5, 5, 5), hash: 'SHA-1', digits: 6, period: 30, trashedAt: 5 },
]
const expected = accounts.slice(0, 3).map(({ id, createdAt, updatedAt, trashedAt, note, pinned, sites, ...d }) => ({
  ...d,
  ...(note && { note }),
  ...(pinned && { pinned }),
  ...(sites.length && { sites }),
}))
const make = async () => new TextEncoder().encode(await exportEncrypted(accounts, PW, LOW))

describe('encrypted backup', () => {
  it('round trips every field and leaves out the trash', async () => {
    const r = await importFile('b.json', await make(), asker(PW).ask)
    expect(r.failures).toEqual([])
    expect(r.drafts).toEqual(expected)
  })

  it('states its format and version', async () => {
    const j = JSON.parse(await exportEncrypted(accounts, PW, LOW))
    expect([j.format, j.version]).toEqual(['xthenticator-backup', 1])
  })

  it('retries after a wrong password', async () => {
    const a = asker('nope nope nope', PW)
    const r = await importFile('b.json', await make(), a.ask)
    expect(r.drafts).toEqual(expected)
    expect(a.prompts).toEqual([false, true])
  })

  it('reports needs-password on cancel', async () => {
    const r = await importFile('b.json', await make(), asker(null).ask)
    expect(reasons(r)).toEqual([['b.json', 'needs-password']])
  })

  it('treats damaged ciphertext as a wrong password', async () => {
    const j = JSON.parse(await exportEncrypted(accounts, PW, LOW))
    j.data = j.data.slice(0, -8) + 'AAAAAAAA'
    const a = asker(PW, null)
    const r = await importFile('b.json', asBytes(j), a.ask)
    expect(reasons(r)).toEqual([['b.json', 'needs-password']])
    expect(a.prompts).toEqual([false, true])
  })

  it.each([{ m: 2 ** 20 + 1 }, { t: 65 }, { p: 17, m: 2 ** 20 }, { m: 4 }, { t: 0 }, { p: 0 }])('refuses cost %j without prompting', async (over) => {
    const j = { ...JSON.parse(await exportEncrypted(accounts, PW, LOW)), ...over }
    const a = asker(PW)
    const start = Date.now()
    const r = await importFile('b.json', asBytes(j), a.ask)
    expect(reasons(r)).toEqual([['b.json', 'too-expensive']])
    expect(a.prompts).toEqual([])
    expect(Date.now() - start).toBeLessThan(500)
  })

  it.each([
    ['missing salt', (j: any) => delete j.salt],
    ['bad base64', (j: any) => (j.iv = '***')],
    ['short iv', (j: any) => (j.iv = 'AAAA')],
    ['short data', (j: any) => (j.data = 'AAAA')],
    ['non-numeric cost', (j: any) => (j.t = 'x')],
  ])('reports corrupt for %s before prompting', async (_n, hurt) => {
    const j = JSON.parse(await exportEncrypted(accounts, PW, LOW))
    hurt(j)
    const a = asker(PW)
    const r = await importFile('b.json', asBytes(j), a.ask)
    expect(reasons(r)).toEqual([['b.json', 'corrupt']])
    expect(a.prompts).toEqual([])
  })

  it('rejects a short password', async () => {
    await expect(exportEncrypted(accounts, '1234567', LOW)).rejects.toBeInstanceOf(BackupPasswordError)
  })

  it('names the file with the local date', () => {
    expect(backupFileName(new Date(2026, 11, 5, 23, 59))).toBe('xthenticator-backup-2026-12-05.json')
    expect(backupFileName(new Date(2026, 0, 9))).toBe('xthenticator-backup-2026-01-09.json')
  })
})
