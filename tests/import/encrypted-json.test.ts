import { describe, expect, it } from 'vitest'
import { importFile } from '../../src/import'
import { PASSWORD, asBytes, asker, fixture, reasons, run, runWith } from './helpers'

const cases = [
  { app: 'Aegis', file: 'aegis-encrypted.json', plain: 'aegis-plain.json' },
  { app: '2FAS', file: '2fas-encrypted.2fas', plain: '2fas-plain.2fas' },
]

describe.each(cases)('$app encrypted', ({ app, file, plain }) => {
  it('opens with the right password and reads the same entries as the plain export', async () => {
    const want = await run(plain)
    const { ask, prompts } = asker(PASSWORD)
    const got = await runWith(file, ask)
    expect(got.drafts).toEqual(want.drafts)
    expect(got.failures.map((f) => f.reason)).toEqual(want.failures.map((f) => f.reason))
    expect(prompts).toEqual([false])
  })

  it('asks again after a wrong password and then succeeds', async () => {
    const { ask, prompts } = asker('nope', PASSWORD)
    const got = await runWith(file, ask)
    expect(got.drafts.length).toBeGreaterThan(0)
    expect(prompts).toEqual([false, true])
  })

  it('reports a cancelled prompt as needing a password', async () => {
    const got = await runWith(file, asker(null).ask)
    expect(got).toEqual({ drafts: [], failures: [{ source: file, reason: 'needs-password', app }] })
  })

  it('reports bad-password when cancelled after a wrong attempt', async () => {
    const got = await runWith(file, asker('nope', null).ask)
    expect(got.failures).toEqual([{ source: file, reason: 'bad-password', app }])
  })

  it('lets later files import after a cancelled one', async () => {
    const results = [await runWith(file, asker(null).ask), await run(plain)]
    expect(results.map((r) => r.drafts.length)).toEqual([0, results[1]!.drafts.length])
    expect(results[1]!.drafts.length).toBeGreaterThan(0)
  })
})

describe('Aegis slots and caps', () => {
  const vault = () => JSON.parse(new TextDecoder().decode(fixture('aegis-encrypted.json')))
  const passwordSlot = (n: number, r: number, p: number) => ({ ...vault().header.slots[2], n, r, p })
  const expensive = async (mutate: (v: any) => void) => {
    const v = vault()
    mutate(v)
    const { ask, prompts } = asker(PASSWORD)
    const started = performance.now()
    const got = await importFile('a.json', asBytes(v), ask)
    expect(performance.now() - started).toBeLessThan(500)
    expect(prompts).toEqual([])
    return got.failures
  }

  it('opens with any password slot', async () => {
    const got = await runWith('aegis-encrypted.json', asker('another password').ask)
    expect(got.drafts.length).toBeGreaterThan(0)
  })

  it('refuses scrypt memory above 128 MiB', async () => {
    expect(await expensive((v) => (v.header.slots[2] = passwordSlot(2 ** 18, 8, 1)))).toEqual([{ source: 'a.json', reason: 'too-expensive', app: 'Aegis' }])
  })

  it('refuses more than 8 slots', async () => {
    expect((await expensive((v) => (v.header.slots = Array(9).fill(v.header.slots[0]))))[0]?.reason).toBe('too-expensive')
  })

  it('bounds the total work across slots', async () => {
    const heavy = passwordSlot(2 ** 17, 8, 16)
    expect((await expensive((v) => (v.header.slots = [heavy, heavy, heavy])))[0]?.reason).toBe('too-expensive')
  })
})

describe('2FAS damaged', () => {
  it('reports a malformed payload as corrupt without asking', async () => {
    const file = JSON.parse(new TextDecoder().decode(fixture('2fas-encrypted.2fas')))
    const { ask, prompts } = asker(PASSWORD)
    const got = await importFile('b.2fas', asBytes({ ...file, servicesEncrypted: 'only-one-part' }), ask)
    expect(reasons(got)).toEqual([['b.2fas', 'corrupt']])
    expect(prompts).toEqual([])
  })
})
