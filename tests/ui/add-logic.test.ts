import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  MAX_BATCH,
  confirmDrafts,
  mask,
  qrBatch,
  qrStatus,
  reasonText,
  secretDraft,
  typedBatch,
  type Advanced,
} from '../../src/ui/add-logic'

const ADV: Advanced = { kind: 'totp', hash: 'SHA-1', digits: '6', period: '30', counter: '0' }
const link = (n: number | string, extra = '') => `otpauth://totp/Svc:user${n}?secret=JBSWY3DPEHPK3PXP${extra}`
const migration = readFileSync('tests/fixtures/google-migration.txt', 'utf8').trim()

it('QR results map to the product messages: Microsoft app-only, damaged migration, other, nothing', () => {
  const b = qrBatch([
    { source: 'ms.png', texts: ['msauth://totp/whatever'] },
    { source: 'dmg.png', texts: ['otpauth-migration://offline?data=AAAA'] },
    { source: 'url.png', texts: ['https://example.com/'] },
    { source: 'blank.png', texts: [] },
    { source: 'broken.png', texts: null },
    { source: 'ok.png', texts: [link(1), 'https://example.com/'] },
  ])
  expect(b.drafts).toHaveLength(1)
  expect(b.failures.map((f) => [f.source, f.reason])).toEqual([
    ['ms.png', 'microsoft'],
    ['dmg.png', 'damaged'],
    ['url.png', 'not-otp'],
    ['blank.png', 'no-qr'],
    ['broken.png', 'image'],
  ])
  expect(reasonText(b.failures[0])).toMatch(/different authenticator app/)
  expect(reasonText(b.failures[1])).toMatch(/damaged or incomplete.*rescanning will not help/i)
  expect(qrStatus(qrBatch([{ source: 'x', texts: ['phonefactor://x'] }]))).toBe('capture.microsoft')
  expect(qrStatus(qrBatch([{ source: 'x', texts: [] }]))).toBe('capture.select')
  expect(qrStatus(qrBatch([{ source: 'x', texts: ['otpauth-migration://offline?data=AAAA'] }]))).toBe('capture.damaged')
})

it('a migration QR yields its accounts and per-entry reasons; link errors get specific reasons', () => {
  const b = qrBatch([{ source: 'g.png', texts: [migration] }])
  expect(b.drafts.map((d) => d.issuer)).toEqual(['Example', 'Bank'])
  expect(b.failures.map((f) => f.reason)).toEqual(['bad-field', 'unsupported'])
  const t = typedBatch(`${link(0)} ${link(1, "&digits=12")} ${link(2, '&period=0')} otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=-1 otpauth://totp/x?secret=!!`, ADV)
  if (typeof t === 'string') throw new Error(t)
  expect(t.failures.map((f) => f.reason)).toEqual(['digits', 'period', 'counter', 'secret'])
})

it('one paste or scan processes at most 500 accounts and says so', () => {
  const b = typedBatch(Array.from({ length: MAX_BATCH + 3 }, (_, i) => link(i)).join('\n'), ADV)
  if (typeof b === 'string') throw new Error(b)
  expect(b.drafts).toHaveLength(500)
  expect(b.capped).toBe(true)
  const q = qrBatch(Array.from({ length: 501 }, (_, i) => ({ source: `${i}`, texts: [link(i)] })))
  expect(q.drafts).toHaveLength(500)
  expect(q.capped).toBe(true)
})

it('failure sources mask secrets and migration data', () => {
  expect(mask('otpauth://totp/a?secret=JBSWY3DP&issuer=A')).toBe('otpauth://totp/a?secret=•••&issuer=A')
  expect(mask('otpauth-migration://offline?data=CkAK%2B')).toBe('otpauth-migration://offline?data=•••')
  const b = typedBatch(`${link(1)} JBSWY3DPEHPK3PXP`, ADV)
  if (typeof b === 'string') throw new Error(b)
  expect(b.failures).toEqual([{ source: '•••', reason: 'link' }])
  expect(JSON.stringify(b.failures)).not.toContain('JBSWY3DP')
})

it('typed secret: prefixes win over Advanced, ranges are checked, a lone bad link is an error', () => {
  expect(secretDraft('jbsw y3dp ehpk 3pxp', ADV)).toMatchObject({ kind: 'totp', digits: 6, period: 30, hash: 'SHA-1' })
  expect(secretDraft('JBSWY3DPEHPK3PXP', { ...ADV, kind: 'hotp', counter: '4', digits: '8', hash: 'SHA-512' })).toMatchObject({ kind: 'hotp', counter: 4, digits: 8, hash: 'SHA-512' })
  expect(secretDraft('stm-JBSWY3DPEHPK3PXP', { ...ADV, kind: 'hotp' })).toMatchObject({ kind: 'steam', digits: 6, period: 30 })
  expect(secretDraft('bliz-JBSWY3DPEHPK3PXP', ADV)).toMatchObject({ kind: 'battle', digits: 8 })
  expect(secretDraft('not a secret!', ADV)).toBe('secret')
  expect(secretDraft('JBSWY3DPEHPK3PXP', { ...ADV, period: '0' })).toBe('period')
  expect(secretDraft('JBSWY3DPEHPK3PXP', { ...ADV, period: '30.5' })).toBe('period')
  expect(secretDraft('JBSWY3DPEHPK3PXP', { ...ADV, digits: '11' })).toBe('digits')
  expect(secretDraft('JBSWY3DPEHPK3PXP', { ...ADV, kind: 'hotp', counter: '-1' })).toBe('counter')
  expect(typedBatch('otpauth://totp/x?secret=%zz', ADV)).toBe('link')
  expect(typedBatch('otpauth://bogus?secret=JBSWY3DPEHPK3PXP', ADV)).toBe('unsupported')
})

it('confirm applies edited names and one group to the batch; more than 64 characters is refused', () => {
  const b = typedBatch(`${link(1)} ${link(2)}`, ADV)
  if (typeof b === 'string') throw new Error(b)
  const out = confirmDrafts(b.drafts, [{ issuer: ' Mail ', name: 'me' }, { issuer: 'Bank', name: 'you' }], ' Work ')
  expect(out).toMatchObject([{ issuer: 'Mail', name: 'me', group: 'Work' }, { issuer: 'Bank', name: 'you', group: 'Work' }])
  expect(confirmDrafts(b.drafts, [], '')!.every((d) => d.group === undefined)).toBe(true)
  expect(confirmDrafts(b.drafts, [], 'é'.repeat(65))).toBeNull()
  expect(confirmDrafts(b.drafts, [], '😀'.repeat(64))).not.toBeNull()
})

it('import failures read in the product’s own words, naming the app where it helps', () => {
  expect(reasonText({ source: 'a.json', reason: 'needs-unencrypted-export', app: 'Bitwarden', file: true })).toMatch(/unencrypted.*Bitwarden/)
  expect(reasonText({ source: 'a.json', reason: 'corrupt', app: 'Aegis', file: true })).toMatch(/Aegis backup is damaged/)
  expect(reasonText({ source: 'a.json', reason: 'corrupt', file: true })).toMatch(/could not be read/)
  expect(reasonText({ source: 'a.json', reason: 'unsupported', file: true })).toMatch(/Unknown format/)
  expect(reasonText({ source: 'a.json #2', reason: 'unsupported', app: 'Aegis' })).toMatch(/not supported/)
  expect(reasonText({ source: 'm.json', reason: 'manifest-file', file: true })).toMatch(/no keys/)
  expect(reasonText({ source: 'b.bin', reason: 'too-large', file: true })).toMatch(/10 MB/)
  expect(reasonText({ source: 'e.json', reason: 'needs-password', file: true })).toMatch(/password/)
})
