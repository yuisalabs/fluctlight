import { describe, expect, it } from 'vitest'
import { newRecoveryCode, normalizeRecoveryCode } from '../../src/crypto/recovery-code'

describe('recovery code', () => {
  it('has 8 groups of 4 Crockford chars', () => {
    expect(newRecoveryCode()).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
  })

  it('is random', () => {
    expect(newRecoveryCode()).not.toBe(newRecoveryCode())
  })

  it('normalizes case, separators and look-alikes', () => {
    const raw = 'abcd efgh-ijkl mnop-qrst-vwxy-0123-4567'.replace('ijkl', 'ioLl')
    expect(normalizeRecoveryCode(raw)).toBe('ABCDEFGH1011MN0PQRSTVWXY01234567')
  })

  it('rejects wrong length and bad chars', () => {
    expect(normalizeRecoveryCode('ABCD-'.repeat(7) + 'ABC')).toBeNull()
    expect(normalizeRecoveryCode('ABCD-'.repeat(7) + 'ABCDE')).toBeNull()
    expect(normalizeRecoveryCode('ABCD-'.repeat(7) + 'ABCU')).toBeNull()
  })

  it('round-trips a generated code', () => {
    const code = newRecoveryCode()
    expect(normalizeRecoveryCode(code.toLowerCase())).toBe(code.replaceAll('-', ''))
  })
})
