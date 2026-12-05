import { describe, expect, it } from 'vitest'
import { P1, runText } from './helpers'

const aegis = (entries: unknown[], groups: unknown[] = []) =>
  JSON.stringify({ version: 1, header: { slots: null, params: null }, db: { version: 3, entries, groups } })
const entry = (info: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: 'totp', name: 'n', issuer: 'i', info: { secret: P1, algo: 'SHA1', digits: 6, period: 30, ...info }, ...extra })

describe('draft limits', () => {
  it('rejects only the entry outside the limits', async () => {
    const r = await runText('a.json', aegis([entry({ digits: 5 }), entry({ period: 3601 }), entry({ digits: 10, period: 3600 }), entry({ secret: '' })]))
    expect(r.drafts).toHaveLength(1)
    expect(r.failures.map((f) => f.source)).toEqual(['a.json #1', 'a.json #2', 'a.json #4'])
  })

  it('counts group length in code points', async () => {
    const groups = [{ uuid: 'ok', name: '\u{1F600}'.repeat(64) }, { uuid: 'long', name: '\u{1F600}'.repeat(65) }]
    const r = await runText('a.json', aegis([entry({}, { groups: ['ok'] }), entry({}, { groups: ['long'] })], groups))
    expect(r.drafts.map((d) => [...(d.group ?? '')].length)).toEqual([64])
    expect(r.failures.map((f) => f.reason)).toEqual(['bad-field'])
  })
})
