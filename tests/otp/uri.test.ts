import { describe, expect, it } from 'vitest'
import { parseOtpUri, toOtpUri } from '../../src/otp/uri'
import { OtpInputError, type Account } from '../../src/otp/account'

const S = 'JBSWY3DPEHPK3PXP'

describe('parseOtpUri', () => {
  it('reads issuer from the label', () => {
    const d = parseOtpUri(`otpauth://totp/Acme:alice@example.com?secret=${S}`)
    expect(d).toMatchObject({ kind: 'totp', issuer: 'Acme', name: 'alice@example.com', hash: 'SHA-1', digits: 6, period: 30 })
    expect(d.secret).toHaveLength(10)
  })

  it('lets the issuer parameter win and strips a repeated prefix', () => {
    expect(parseOtpUri(`otpauth://totp/Other:bob?secret=${S}&issuer=Acme`)).toMatchObject({ issuer: 'Acme', name: 'bob' })
    expect(parseOtpUri(`otpauth://totp/Acme:bob?secret=${S}&issuer=Acme`)).toMatchObject({ issuer: 'Acme', name: 'bob' })
    expect(parseOtpUri(`otpauth://totp/bob?secret=${S}&issuer=Acme`)).toMatchObject({ issuer: 'Acme', name: 'bob' })
  })

  it('splits at the raw colon before decoding, and at an encoded one when none is raw', () => {
    expect(parseOtpUri(`otpauth://totp/A%20B:c%3Ad?secret=${S}`)).toMatchObject({ issuer: 'A B', name: 'c:d' })
    expect(parseOtpUri(`otpauth://totp/Acme%3Aalice?secret=${S}`)).toMatchObject({ issuer: 'Acme', name: 'alice' })
  })

  it('reads algorithm, digits, period and counter', () => {
    expect(parseOtpUri(`otpauth://totp/x?secret=${S}&algorithm=SHA256&digits=8&period=60`)).toMatchObject({ hash: 'SHA-256', digits: 8, period: 60 })
    expect(parseOtpUri(`otpauth://hotp/x?secret=${S}&counter=7`)).toMatchObject({ kind: 'hotp', counter: 7 })
  })

  it('maps steam by type, encoder, or issuer with 5 digits', () => {
    const fixed = { kind: 'steam', hash: 'SHA-1', digits: 6, period: 30 }
    expect(parseOtpUri(`otpauth://steam/x?secret=${S}`)).toMatchObject(fixed)
    expect(parseOtpUri(`otpauth://totp/x?secret=${S}&encoder=steam`)).toMatchObject(fixed)
    expect(parseOtpUri(`otpauth://totp/Steam:x?secret=${S}&digits=5`)).toMatchObject(fixed)
  })

  it('does not turn hotp links into steam', () => {
    expect(parseOtpUri(`otpauth://hotp/x?secret=${S}&encoder=steam`)).toMatchObject({ kind: 'hotp' })
    expect(parseOtpUri(`otpauth://hotp/Steam:x?secret=${S}&digits=6`)).toMatchObject({ kind: 'hotp' })
  })

  it('honours secret prefixes', () => {
    expect(parseOtpUri(`otpauth://totp/x?secret=blz-${S}`)).toMatchObject({ kind: 'battle', digits: 8, period: 30, hash: 'SHA-1' })
  })

  it.each([
    ['digits=5', `otpauth://totp/x?secret=${S}&digits=5`],
    ['digits=11', `otpauth://totp/x?secret=${S}&digits=11`],
    ['period=0', `otpauth://totp/x?secret=${S}&period=0`],
    ['period=3601', `otpauth://totp/x?secret=${S}&period=3601`],
    ['digits non-integer', `otpauth://totp/x?secret=${S}&digits=6.5`],
    ['negative counter', `otpauth://hotp/x?secret=${S}&counter=-1`],
    ['unknown kind', `otpauth://foo/x?secret=${S}`],
    ['unknown algorithm', `otpauth://totp/x?secret=${S}&algorithm=MD5`],
    ['missing secret', 'otpauth://totp/x'],
    ['bad scheme', `http://totp/x?secret=${S}`],
    ['bad percent-encoding', `otpauth://totp/%E0%A4%A?secret=${S}`],
  ])('rejects %s', (_n, uri) => {
    expect(() => parseOtpUri(uri)).toThrow(OtpInputError)
  })
})

describe('toOtpUri', () => {
  const acc = (over: Partial<Account>): Account => ({
    id: '1', kind: 'totp', issuer: 'A:cme & Co', name: 'al ice@x.io', secret: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    hash: 'SHA-256', digits: 8, period: 45, note: '', pinned: false, sites: [], createdAt: 0, updatedAt: 0, ...over,
  })

  it.each([
    acc({}),
    acc({ kind: 'hotp', counter: 12 }),
    acc({ kind: 'steam', hash: 'SHA-1', digits: 6, period: 30 }),
    acc({ kind: 'battle', hash: 'SHA-1', digits: 8, period: 30 }),
    acc({ issuer: '' }),
    acc({ issuer: '', name: 'a:b' }),
  ])('round-trips $kind', (a) => {
    const d = parseOtpUri(toOtpUri(a))
    expect(d).toMatchObject({ kind: a.kind, issuer: a.issuer, name: a.name, hash: a.hash, digits: a.digits, period: a.period })
    expect(d.counter).toBe(a.counter)
    expect(d.secret).toEqual(a.secret)
  })
})
