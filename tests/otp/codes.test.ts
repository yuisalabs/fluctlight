import { describe, expect, it } from 'vitest'
import { base32Decode } from '../../src/otp/base32'
import { generateCode } from '../../src/otp/codes'

const enc = new TextEncoder()
const seed = enc.encode('12345678901234567890')
const seed256 = enc.encode('12345678901234567890123456789012')
const seed512 = enc.encode('1234567890123456789012345678901234567890123456789012345678901234')
const base = { period: 30, digits: 6, hash: 'SHA-1' as const }

describe('generateCode', () => {
  it('matches RFC 4226 HOTP vectors', async () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
    for (const [counter, code] of expected.entries()) {
      expect(await generateCode({ ...base, kind: 'hotp', secret: seed, counter }, 0)).toBe(code)
    }
  })

  it('matches RFC 6238 TOTP vectors at T=59', async () => {
    const t = (hash: 'SHA-1' | 'SHA-256' | 'SHA-512', secret: Uint8Array) =>
      generateCode({ kind: 'totp', secret, hash, digits: 8, period: 30 }, 59_000)
    expect(await t('SHA-1', seed)).toBe('94287082')
    expect(await t('SHA-256', seed256)).toBe('46119246')
    expect(await t('SHA-512', seed512)).toBe('90693936')
  })

  // Expected values computed outside this code base with Node's crypto module
  // following Steam's documented algorithm (HMAC-SHA1, dynamic truncation, base-26 digits).
  it('computes Steam codes', async () => {
    const steam = (ms: number) =>
      generateCode({ kind: 'steam', secret: seed, hash: 'SHA-256', digits: 8, period: 60 }, ms)
    expect(await steam(59_000)).toBe('PV9M4')
    expect(await steam(1_111_111_109_000)).toBe('PY4YB')
    expect(await steam(1_234_567_890_000)).toBe('VHHQY')
  })

  // Published vector from KeePassXC tests/TestTotp.cpp (Steam secret, base32).
  it('matches a published Steam vector', async () => {
    const secret = base32Decode('63BEDWCQZKTQWPESARIERL5DTTQFCJTK')
    expect(await generateCode({ ...base, kind: 'steam', secret }, 1_511_200_518_000)).toBe('FR8RV')
  })

  it('ignores stored parameters for Battle.net: 8 digits, SHA-1, 30 s', async () => {
    const code = await generateCode({ kind: 'battle', secret: seed, hash: 'SHA-256', digits: 6, period: 60 }, 59_000)
    expect(code).toBe('94287082')
  })

  it('supports 10 digits', async () => {
    const code = await generateCode({ ...base, kind: 'totp', secret: seed, digits: 10 }, 59_000)
    expect(code).toBe('1094287082')
  })
})
