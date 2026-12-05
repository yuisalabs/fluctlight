import { describe, expect, it } from 'vitest'
import { importFile } from '../../src/import'
import { PASSWORD, asBytes, asker, fixture, reasons, run, runWith } from './helpers'

const cases = [
  { app: 'Aegis', file: 'aegis-encrypted.json', plain: 'aegis-plain.json' },
  { app: '2FAS', file: '2fas-encrypted.2fas', plain: '2fas-plain.2fas' },
  { app: '2FA Authenticator', file: '2fa-authenticator-encrypted.json', plain: '2fa-authenticator-plain.json' },
  { app: 'Authenticator', file: 'authenticator-ext-v1.json', plain: 'authenticator-ext-plain.json' },
  { app: 'Authenticator', file: 'authenticator-ext-v2.json', plain: 'authenticator-ext-plain.json' },
  { app: 'Authenticator', file: 'authenticator-ext-v3.json', plain: 'authenticator-ext-plain.json' },
]

describe.each(cases)('$app encrypted ($file)', ({ app, file, plain }) => {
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

  it('reports needs-password also when cancelled after a wrong attempt', async () => {
    const got = await runWith(file, asker('nope', null).ask)
    expect(got.failures).toEqual([{ source: file, reason: 'needs-password', app }])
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

  it('counts the per-lane scrypt memory (large p, small N)', async () => {
    expect(await expensive((v) => (v.header.slots[2] = passwordSlot(2, 8, 2 ** 20)))).toEqual([{ source: 'a.json', reason: 'too-expensive', app: 'Aegis' }])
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

const load = (name: string) => JSON.parse(new TextDecoder().decode(fixture(name)))

describe('2FA Authenticator caps', () => {
  const file = () => load('2fa-authenticator-encrypted.json')
  const refused = async (patch: Record<string, unknown>, reason: string) => {
    const { ask, prompts } = asker(PASSWORD)
    const started = performance.now()
    const got = await importFile('t.json', asBytes({ ...file(), ...patch }), ask)
    expect(performance.now() - started).toBeLessThan(500)
    expect(got.failures).toEqual([{ source: 't.json', reason, app: '2FA Authenticator' }])
    expect(prompts).toEqual([])
  }

  it('refuses more than 10,000,000 iterations before deriving', () => refused({ iterations: 10_000_001 }, 'too-expensive'))
  it('treats a non-integer or missing iteration count as damaged', async () => {
    await refused({ iterations: 1.5 }, 'corrupt')
    await refused({ iterations: 0 }, 'corrupt')
  })

  it('normalises the password (NFKC) as the app does', async () => {
    const got = await runWith('2fa-authenticator-encrypted.json', asker(PASSWORD.replace('c', String.fromCodePoint(0xff43))).ask)
    expect(got.drafts.length).toBeGreaterThan(0)
  })
})

describe('Authenticator extension keys', () => {
  const refused = async (name: string, mutate: (v: any) => void, reason: string) => {
    const v = load(name)
    mutate(v)
    const { ask, prompts } = asker(PASSWORD)
    const started = performance.now()
    const got = await importFile('t.json', asBytes(v), ask)
    expect(performance.now() - started).toBeLessThan(500)
    expect(got.failures).toEqual([{ source: 't.json', reason, app: 'Authenticator' }])
    expect(prompts).toEqual([])
  }
  const KEY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

  it('refuses argon2 memory above 1 GiB in the key record', () =>
    refused('authenticator-ext-v3.json', (v) => (v[KEY].hash = v[KEY].hash.replace('m=64', 'm=1048577')), 'too-expensive'))
  it('refuses argon2 passes above 64 in the old key', () =>
    refused('authenticator-ext-v2.json', (v) => (v.key.hash = v.key.hash.replace('t=1', 't=65')), 'too-expensive'))
  it('treats a missing key record as damaged', () => refused('authenticator-ext-v3.json', (v) => delete v[KEY], 'corrupt'))
  it('treats an unparseable key hash as damaged', () => refused('authenticator-ext-v3.json', (v) => (v[KEY].hash = 'x'), 'corrupt'))

  it('rejects only the entries whose key is missing', async () => {
    const v = load('authenticator-ext-v3.json')
    v['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'].keyId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const got = await importFile('m.json', asBytes(v), asker(PASSWORD).ask)
    const want = await run('authenticator-ext-plain.json')
    expect(got.drafts).toHaveLength(want.drafts.length - 1)
    expect(got.failures.map((f) => f.reason).sort()).toEqual([...want.failures.map((f) => f.reason), 'corrupt'].sort())
  })
})
