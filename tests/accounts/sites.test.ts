import { describe, expect, it } from 'vitest'
import { normalizeSite, normalizeSites } from '../../src/accounts/sites'

describe('normalizeSite', () => {
  it('keeps only a lower-case host without www or trailing dot', () => {
    expect(normalizeSite('https://WWW.Example.com./login?x=1')).toBe('example.com')
    expect(normalizeSite('Sub.Example.com')).toBe('sub.example.com')
    expect(normalizeSite('*.example.com')).toBe('example.com')
  })

  it('rejects empty, spaced, long and non-web input', () => {
    expect(normalizeSite('  ')).toBeNull()
    expect(normalizeSite('not a host')).toBeNull()
    expect(normalizeSite(`${'a'.repeat(250)}.com`)).toBeNull()
    expect(normalizeSite('androidapp://com.example')).toBeNull()
  })

  it('dedupes and caps at 20', () => {
    expect(normalizeSites(['a.com', 'https://a.com', 'www.a.com'])).toEqual(['a.com'])
    expect(normalizeSites(Array.from({ length: 30 }, (_, i) => `h${i}.com`))).toHaveLength(20)
  })
})
