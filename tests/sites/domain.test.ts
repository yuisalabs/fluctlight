import { describe, expect, it } from 'vitest'
import { registrable, siteOf } from '../../src/sites/domain'

describe('siteOf', () => {
  it('returns the registrable domain', () => {
    expect(siteOf('https://login.accounts.example.com/x')).toBe('example.com')
    expect(siteOf('http://www.bbc.co.uk')).toBe('bbc.co.uk')
    expect(siteOf('https://a.b.shop.com.au')).toBe('shop.com.au')
  })
  it('treats hosting platform subdomains as different sites', () => {
    expect(siteOf('https://foo.github.io')).toBe('foo.github.io')
    expect(siteOf('https://bar.github.io')).not.toBe(siteOf('https://foo.github.io'))
  })
  it('has no site for non-web, single-label, IP and unparseable input', () => {
    for (const u of ['http://localhost', 'ftp://example.com', 'chrome://settings', 'https://192.168.0.1', 'https://[::1]/', 'nope', ''])
      expect(siteOf(u)).toBeNull()
  })
  it('uses more suffixes and never returns a bare suffix', () => {
    expect(registrable('x.ne.kr')).toBe('x.ne.kr')
    expect(registrable('a.b.example.ck')).toBe('b.example.ck')
    expect(registrable('ne.kr')).toBeNull()
    expect(registrable('co.uk')).toBeNull()
    expect(registrable('github.io')).toBeNull()
  })
})
