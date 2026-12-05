import { describe, expect, it } from 'vitest'
import { ascii, b32, P1, P2, P3, run } from './helpers'

describe('otpauth links', () => {
  it('reads every link and reports the broken one', async () => {
    const r = await run('links.txt')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 7 },
      { kind: 'totp', issuer: 'Late', name: 'carol', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 60 },
    ])
    expect(r.failures).toEqual([{ source: 'links.txt #3', reason: 'bad-field', app: 'otpauth links' }])
  })
})

describe('Google Authenticator migration', () => {
  it('decodes the payload, strips the service prefix and rejects odd digit codes', async () => {
    const r = await run('google-migration.txt')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: ascii('12345678901234567890'), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: ascii('abcdefghij'), hash: 'SHA-256', digits: 8, period: 30, counter: 5 },
    ])
    expect(r.failures.map((f) => [f.source, f.reason])).toEqual([
      ['google-migration.txt #3', 'bad-field'],
      ['google-migration.txt #4', 'unsupported'],
    ])
  })

  it('reports a damaged link as corrupt', async () => {
    const r = await run('bad.txt', new TextEncoder().encode('otpauth-migration://offline?data=AAAA'))
    expect(r.failures[0].reason).toBe('corrupt')
  })
})
