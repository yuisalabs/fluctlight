import { describe, expect, it } from 'vitest'
import { b32, P1, P2, P3, run, runText } from './helpers'

const reasons = (r: Awaited<ReturnType<typeof run>>) => r.failures.map((f) => [f.source, f.reason])

describe('FreeOTP+', () => {
  it('follows the stored order, puts unlisted tokens last and detects Steam', async () => {
    const r = await run('freeotp-plus.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Personal' },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'hotp', issuer: 'My Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 4 },
      { kind: 'totp', issuer: 'Late', name: 'carol', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(reasons(r)).toEqual([['freeotp-plus.json #4', 'unsupported']])
  })
})

describe('FreeOTP 1.x token preferences', () => {
  it('reads JSON and legacy link values in stored order', async () => {
    const r = await run('freeotp1-tokens.xml')
    expect(r.drafts.map((d) => [d.issuer, d.name, d.kind, d.period])).toEqual([
      ['Example', 'alice@example.com', 'totp', 30],
      ['Old', 'dave', 'totp', 45],
      ['My Bank', 'bob', 'hotp', 30],
      ['Late', 'carol', 'totp', 30],
    ])
    expect(r.drafts[0].group).toBe('Personal')
    expect(r.failures).toEqual([])
  })

  it('reports a truncated file as corrupt', async () => {
    expect((await run('freeotp1-truncated.xml')).failures).toEqual([{ source: 'freeotp1-truncated.xml', reason: 'corrupt', app: 'FreeOTP' }])
  })
})

describe('andOTP', () => {
  it('reads plain entries; first tag is the group', async () => {
    const r = await run('andotp-plain.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Work' },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 9 },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(reasons(r)).toEqual([
      ['andotp-plain.json #4', 'unsupported'],
      ['andotp-plain.json #5', 'bad-field'],
    ])
  })
})

describe('Raivo', () => {
  it('reads string-typed fields and keeps pinned', async () => {
    const r = await run('raivo.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, pinned: true },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 3 },
      { kind: 'totp', issuer: 'Slow', name: 'carol', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 60 },
    ])
    expect(reasons(r)).toEqual([['raivo.json #3', 'unsupported']])
  })

  it('asks for an unencrypted export when given the zip', async () => {
    expect((await run('raivo-export.zip')).failures).toEqual([{ source: 'raivo-export.zip', reason: 'needs-unencrypted-export', app: 'Raivo OTP' }])
  })
})

describe('Authy dump', () => {
  it('reads links and uses the name when the link has none', async () => {
    const r = await run('authy-dump.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'totp', issuer: '', name: 'Nameless', secret: b32(P2), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(reasons(r)).toEqual([['authy-dump.json #3', 'bad-field']])
  })
})

describe('Proton Authenticator', () => {
  it('reads Totp and Steam entries, keeps notes and names nameless entries', async () => {
    const r = await run('proton.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, note: 'work account' },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'totp', issuer: '', name: 'Nameless', secret: b32(P2), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(reasons(r)).toEqual([['proton.json #4', 'bad-field']])
  })

  it('asks for an unencrypted export', async () => {
    expect((await run('proton-encrypted.json')).failures).toEqual([{ source: 'proton-encrypted.json', reason: 'needs-unencrypted-export', app: 'Proton Authenticator' }])
  })
})

describe('FreeOTP 1.x hostile input', () => {
  it('handles about 2 MB of unclosed string tags quickly', async () => {
    const text = `<map>${'<string name="a">x'.repeat(120_000)}</map>`
    const start = performance.now()
    const r = await runText('hostile.xml', text)
    expect(performance.now() - start).toBeLessThan(1000)
    expect(r.drafts).toEqual([])
  })
})
