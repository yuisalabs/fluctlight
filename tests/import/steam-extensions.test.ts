import { describe, expect, it } from 'vitest'
import { ascii, b32, P1, P2, P3, run } from './helpers'

const reasons = (r: Awaited<ReturnType<typeof run>>) => r.failures.map((f) => [f.source, f.reason])

describe('Steam Desktop Authenticator', () => {
  it('reads only the shared secret and account name', async () => {
    const r = await run('sda-account.maFile')
    expect(r.drafts).toEqual([
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: ascii('12345678901234567890'), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(r.failures).toEqual([])
  })

  it('explains the manifest file', async () => {
    expect((await run('sda-manifest.json')).failures).toEqual([{ source: 'sda-manifest.json', reason: 'manifest-file', app: 'Steam Desktop Authenticator' }])
  })

  it('asks for an unencrypted export when the account file is encrypted', async () => {
    expect((await run('sda-encrypted.maFile')).failures).toEqual([
      { source: 'sda-encrypted.maFile', reason: 'needs-unencrypted-export', app: 'Steam Desktop Authenticator' },
    ])
  })
})

describe('Authenticator extension plain backup', () => {
  it('keeps index order and pinned flags and reads hex variants', async () => {
    const r = await run('authenticator-ext-plain.json')
    const seed = ascii('12345678901234567890')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, pinned: true },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 5 },
      { kind: 'totp', issuer: 'HexTotp', name: '', secret: seed, hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'hotp', issuer: 'HexHotp', name: '', secret: seed, hash: 'SHA-1', digits: 6, period: 30, counter: 2 },
      { kind: 'battle', issuer: 'Battle', name: 'b', secret: b32(P2), hash: 'SHA-1', digits: 8, period: 30 },
    ])
    expect(reasons(r)).toEqual([['authenticator-ext-plain.json #7', 'unsupported']])
  })
})

describe('2FA Authenticator plain backup', () => {
  it('keeps group, pinned, Steam type and sites', async () => {
    const r = await run('2fa-authenticator-plain.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Work', pinned: true, sites: ['example.com', 'test.org'] },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'totp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 7, period: 60 },
    ])
    expect(reasons(r)).toEqual([['2fa-authenticator-plain.json #4', 'unsupported']])
  })
})
