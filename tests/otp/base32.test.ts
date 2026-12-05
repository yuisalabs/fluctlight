import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, readSecretText } from '../../src/otp/base32'
import { OtpInputError } from '../../src/otp/account'

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))

describe('base32', () => {
  it.each([
    ['', ''],
    ['f', 'MY======'],
    ['fo', 'MZXQ===='],
    ['foobar', 'MZXW6YTBOI======'],
  ])('RFC 4648 vector %j', (plain, enc) => {
    expect(base32Encode(ascii(plain))).toBe(enc)
    expect(base32Decode(enc)).toEqual(ascii(plain))
  })

  it('tolerates lowercase, spaces, hyphens and missing padding', () => {
    expect(base32Decode('mzxw 6ytb-oi')).toEqual(ascii('foobar'))
  })

  it('rejects bad characters and impossible lengths', () => {
    expect(() => base32Decode('MZXW1')).toThrow(OtpInputError)
    expect(() => base32Decode('MZX')).toThrow(OtpInputError)
  })
})

describe('readSecretText', () => {
  it('reads plain base32', () => {
    expect(readSecretText('MZXW6YTBOI')).toEqual({ secret: ascii('foobar') })
  })

  it('falls back to hex, fixing odd length', () => {
    expect(readSecretText('0a1b').secret).toEqual(new Uint8Array([0x0a, 0x1b]))
    expect(readSecretText('0a1b2').secret).toEqual(new Uint8Array([0x0a, 0x1b, 0x20]))
    expect(readSecretText('0a1b0').secret).toEqual(new Uint8Array([0x0a, 0x1b]))
  })

  it('rejects text that is neither base32 nor hex', () => {
    expect(() => readSecretText('!!!')).toThrow(OtpInputError)
    expect(() => readSecretText('')).toThrow(OtpInputError)
  })

  it('maps prefixes to kinds, case-insensitively', () => {
    expect(readSecretText('STM-MZXW6YTBOI').kind).toBe('steam')
    expect(readSecretText('blz-0a1b').kind).toBe('battle')
    expect(readSecretText('Bliz-0a1b').kind).toBe('battle')
  })

  it('prefers the 20-byte reading for Steam secrets', () => {
    const key = new Uint8Array(20).map((_, i) => 200 + i)
    const b64 = btoa(String.fromCharCode(...key))
    const b32 = base32Encode(key)
    expect(readSecretText(`stm-${b64}`).secret).toEqual(key)
    expect(readSecretText(`stm-${b64.replace(/\+/g, '-').replace(/\//g, '_')}`).secret).toEqual(key)
    expect(readSecretText(`stm-${b64.slice(0, 10)}\n${b64.slice(10)}`).secret).toEqual(key)
    expect(readSecretText(`stm-${b32}`).secret).toEqual(key)
    expect(readSecretText(`stm-${b32.replace(/(.{4})/g, '$1 ')}`).secret).toEqual(key)
  })
})
