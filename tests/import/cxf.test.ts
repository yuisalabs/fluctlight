import { describe, expect, it } from 'vitest'
import { b32, P1, P2, run } from './helpers'

describe('CXF', () => {
  it('imports TOTP credentials only', async () => {
    const r = await run('cxf.json')
    expect(r.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30, group: 'Work', pinned: true, sites: ['example.com'] },
      { kind: 'totp', issuer: 'Strong', name: '', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 60 },
    ])
    expect(r.failures).toEqual([{ source: 'cxf.json #3', reason: 'unsupported', app: 'FIDO Credential Exchange' }])
  })
})
