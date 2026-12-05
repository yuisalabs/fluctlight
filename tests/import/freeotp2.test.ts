import { describe, expect, it } from 'vitest'
import { importFile } from '../../src/import'
import { P1, P2, P3, PASSWORD, asker, b32, fixture, reasons, run, runWith } from './helpers'

const FILE = 'freeotp2-backup.xml'

describe('FreeOTP 2 backup', () => {
  it('opens with the password and reads the tokens', async () => {
    const { ask, prompts } = asker(PASSWORD)
    const got = await runWith(FILE, ask)
    expect(got.drafts).toEqual([
      { kind: 'totp', issuer: 'Example', name: 'alice@example.com', secret: b32(P1), hash: 'SHA-1', digits: 6, period: 30 },
      { kind: 'hotp', issuer: 'Bank', name: 'bob', secret: b32(P2), hash: 'SHA-256', digits: 8, period: 30, counter: 4 },
      { kind: 'steam', issuer: 'Steam', name: 'gabe', secret: b32(P3), hash: 'SHA-1', digits: 6, period: 30 },
    ])
    expect(reasons(got)).toEqual([
      [`${FILE} #4`, 'unsupported'],
      [`${FILE} #5`, 'corrupt'],
    ])
    expect(prompts).toEqual([false])
  })

  it('asks again after a wrong password', async () => {
    const { ask, prompts } = asker('nope', PASSWORD)
    expect((await runWith(FILE, ask)).drafts).toHaveLength(3)
    expect(prompts).toEqual([false, true])
  })

  it('reports a cancelled prompt as needing a password', async () => {
    const got = await runWith(FILE, asker(null).ask)
    expect(got).toEqual({ drafts: [], failures: [{ source: FILE, reason: 'needs-password', app: 'FreeOTP' }] })
  })

  it('refuses more than 5,000,000 iterations before asking or deriving', async () => {
    const { ask, prompts } = asker(PASSWORD)
    const started = performance.now()
    const got = await runWith('freeotp2-expensive.xml', ask)
    expect(performance.now() - started).toBeLessThan(500)
    expect(got.failures).toEqual([{ source: 'freeotp2-expensive.xml', reason: 'too-expensive', app: 'FreeOTP' }])
    expect(prompts).toEqual([])
  })

  it('reports a truncated stream as corrupt', async () => {
    const bytes = fixture(FILE)
    const got = await importFile('cut.xml', bytes.slice(0, bytes.length - 40), asker(PASSWORD).ask)
    expect(reasons(got)).toEqual([['cut.xml', 'corrupt']])
  })

  it('reports a stream that is not a map as corrupt', async () => {
    const got = await run('x.xml', Uint8Array.from([0xac, 0xed, 0, 5, 0x74, 0, 2, 0x68, 0x69]))
    expect(reasons(got)).toEqual([['x.xml', 'corrupt']])
  })
})
