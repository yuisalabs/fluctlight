import { describe, expect, it } from 'vitest'
import { b32, P1, P2, P3, run } from './helpers'

describe('Aegis plain', () => {
  it('reads entries, first group, note and favorite', async () => {
    const r = await run('aegis-plain.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Work', note: 'work login', pinned: true },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 12 },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'totp', issuer: 'Last', name: 'carol', secret: b32(P2), hash: 'SHA-512', digits: 7, period: 45 },
    ])
    expect(r.failures.map((f) => [f.source, f.reason])).toEqual([
      ['aegis-plain.json #4', 'unsupported'],
      ['aegis-plain.json #5', 'bad-field'],
    ])
  })
})

describe('2FAS plain', () => {
  it('follows display order and maps groups', async () => {
    const r = await run('2fas-plain.2fas')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'First', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Personal' },
      { kind: 'hotp', issuer: 'Second', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 60, counter: 3 },
      { kind: 'totp', issuer: 'Third', name: 'carol', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(r.failures.map((f) => [f.source, f.reason])).toEqual([['2fas-plain.2fas #5', 'unsupported']])
  })
})

describe('Bitwarden', () => {
  it('reads login TOTP values and fills missing names', async () => {
    const r = await run('bitwarden-plain.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Finance', note: 'remember', pinned: true, sites: ['example.com'] },
      { kind: 'steam', issuer: 'Gaming', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'totp', issuer: 'Bare', name: 'bob', secret: b32(P2), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(r.failures.map((f) => [f.source, f.reason])).toEqual([['bitwarden-plain.json #4', 'bad-field']])
  })

  it('asks for an unencrypted export', async () => {
    const r = await run('bitwarden-encrypted.json')
    expect(r.failures).toEqual([{ source: 'bitwarden-encrypted.json', reason: 'needs-unencrypted-export', app: 'Bitwarden' }])
  })
})
