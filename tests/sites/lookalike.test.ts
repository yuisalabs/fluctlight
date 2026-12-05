import { describe, expect, it } from 'vitest'
import type { Account } from '../../src/otp/account'
import { lookalikeRisk } from '../../src/sites/lookalike'

const acc = (o: Partial<Account>): Account => ({
  id: 'x', kind: 'totp', issuer: '', name: '', secret: new Uint8Array(1), hash: 'SHA-1', digits: 6, period: 30,
  note: '', pinned: false, sites: [], createdAt: 0, updatedAt: 0, ...o,
})
const paypal = acc({ issuer: 'PayPal' })

describe('lookalikeRisk', () => {
  it('detects the three core kinds', () => {
    expect(lookalikeRisk('https://paypa1.com', paypal)).toEqual({ kind: 'typo', like: 'paypal.com' })
    expect(lookalikeRisk('https://xn--pypal-4ve.com', paypal)).toEqual({ kind: 'punycode', like: 'paypal.com' })
    expect(lookalikeRisk('https://paypal.com.evil.io', paypal)).toEqual({ kind: 'embedded', like: 'paypal.com' })
    expect(lookalikeRisk('https://paypal-com.evil.io', paypal)?.kind).toBe('embedded')
  })
  it('detects homoglyph and lure kinds', () => {
    expect(lookalikeRisk('https://rnicrosoft.com', acc({ issuer: 'Microsoft' }))?.kind).toBe('homoglyph')
    expect(lookalikeRisk('https://paypal-secure-login.com', paypal)?.kind).toBe('lure')
    expect(lookalikeRisk('https://paypalverify2.net', paypal)?.kind).toBe('lure')
  })
  it('never warns for real, bound, trusted or unrelated pages', () => {
    expect(lookalikeRisk('https://www.paypal.com', paypal)).toBeNull()
    expect(lookalikeRisk('https://paypal.de', paypal)).toBeNull()
    expect(lookalikeRisk('https://example.com', paypal)).toBeNull()
    expect(lookalikeRisk('https://paypal-online.com', paypal)).toBeNull()
    expect(lookalikeRisk('https://paypa1.com', paypal, { trusted: ['paypa1.com'] })).toBeNull()
    expect(lookalikeRisk('https://paypa1.com', paypal, { filledHosts: ['paypa1.com'] })).toBeNull()
    expect(lookalikeRisk('https://paypa1.com', acc({ issuer: 'PayPal', sites: ['paypa1.com'] }))).toBeNull()
  })
  it('does not warn a user with two similar brands, or on other real services', () => {
    expect(lookalikeRisk('https://paypa1.com', paypal, { others: [acc({ id: 'y', issuer: 'Paypa1' })] })).toBeNull()
    expect(lookalikeRisk('https://github.com', acc({ issuer: 'Gitlab' }))).toBeNull()
    expect(lookalikeRisk('https://gitlab.com', acc({ issuer: 'Github' }))).toBeNull()
  })
  it('ignores short or generic names and unsplittable hosts', () => {
    expect(lookalikeRisk('https://goog1e.com', acc({ issuer: 'abc' }))).toBeNull()
    expect(lookalikeRisk('https://logln.com', acc({ issuer: 'Login' }))).toBeNull()
    for (const u of ['http://localhost', 'https://10.0.0.1', 'https://paypa1.com:8443']) expect(lookalikeRisk(u, paypal)).toBeNull()
  })
  it('uses a bound site as the known domain', () => {
    const a = acc({ issuer: 'Corp VPN', sites: ['sso.acmecorp.com'] })
    expect(lookalikeRisk('https://acmecorp.co', a)).toBeNull()
    expect(lookalikeRisk('https://acmec0rp.com', a)).toEqual({ kind: 'typo', like: 'acmecorp.com' })
  })
  it('treats a hyphen difference as homoglyph when the account was filled there', () => {
    const a = acc({ issuer: 'Foo' })
    expect(lookalikeRisk('https://my-bank.com', a, { filledHosts: ['mybank.org'] })?.kind).toBe('homoglyph')
  })
})
