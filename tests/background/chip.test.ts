// @vitest-environment-options {"url": "https://examp1e.com/login"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CONTENT_SENDER, PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import { installChip } from '../../src/background/chip'
import { installRouter } from '../../src/background/messages'
import { lock } from '../../src/vault/session'
import { readAccounts, setupVault, updateAccounts } from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))
vi.mock('../../src/background/clock', () => ({ clockOffset: async () => 0 }))

const URL = 'https://examp1e.com/login'
const T0 = 1_700_000_005_000
const SENDER: chrome.runtime.MessageSender = { ...CONTENT_SENDER, url: URL, tab: { id: 7, url: URL, windowId: 1 } as chrome.tabs.Tab }
let fake: ReturnType<typeof installChromeFake>
const chip = (msg: unknown, sender = SENDER) => fake.send(msg, sender)

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  document.body.innerHTML = '<input name="otp">'
  document.querySelector('input')!.focus()
  delete (globalThis as Record<string, unknown>).__xthenticatorPin
  await setupVault(PASSWORD)
  await updateAccounts(() => [
    { ...account('bound'), issuer: 'Examp1e', sites: ['examp1e.com'], note: 'private note', group: 'Work' },
    { ...account('loose'), issuer: 'Zeta' },
    { ...account('alpha'), issuer: 'Alpha', sites: ['alpha.test'] },
    { ...account('gone'), trashedAt: T0 },
  ])
  fake.addWindow(1)
  fake.addTab({ id: 7, url: URL, windowId: 1 })
  installRouter()
  installChip()
})
afterEach(() => vi.useRealTimers())

it('chip-list carries only ids and names, never secrets, codes, sites, notes or groups', async () => {
  const reply = (await chip({ t: 'chip-list' })) as { ok: true; value: { locked: false; matches: object[]; others: null } }
  expect(reply).toEqual({ ok: true, value: { locked: false, matches: [{ id: 'bound', issuer: 'Examp1e', name: 'bound@example.com' }], others: null } })
  expect(JSON.stringify(reply)).not.toMatch(/secret|code|sites|note|group|lastUsed|private|Work/i)
})

it('chip-list without matches sends the other accounts sorted by service name, without trashed ones', async () => {
  const other = { ...SENDER, url: 'https://nothing.test/' }
  const { value } = (await chip({ t: 'chip-list' }, other)) as { value: { matches: unknown[]; others: { id: string }[] } }
  expect(value.matches).toEqual([])
  expect(value.others.map((a) => a.id)).toEqual(['alpha', 'bound', 'loose'])
  for (const a of value.others) expect(Object.keys(a).sort()).toEqual(['id', 'issuer', 'name'])
})

it('chip-list reports the locked state and nothing else', async () => {
  await lock()
  expect(await chip({ t: 'chip-list' })).toEqual({ ok: true, value: { locked: true } })
})

it('chip messages from extension pages or other extensions get no reply; view messages from content scripts neither', async () => {
  expect(await fake.send({ t: 'chip-list' }, PAGE_SENDER)).toBeUndefined()
  expect(await fake.send({ t: 'chip-fill', id: 'bound' }, PAGE_SENDER)).toBeUndefined()
  expect(await fake.send({ t: 'chip-list' }, { ...SENDER, id: 'other-extension' })).toBeUndefined()
  expect(await fake.send({ t: 'chip-list' }, { ...SENDER, tab: undefined })).toBeUndefined()
  expect(await chip({ t: 'accounts' })).toBeUndefined()
  expect(await chip({ t: 'fill', accountId: 'bound', tabId: 7 })).toBeUndefined()
})

it('chip-fill computes the code in the background and replies with the result only', async () => {
  const reply = await chip({ t: 'chip-fill', id: 'bound' })
  expect(reply).toEqual({ ok: true, value: 'filled' })
  expect(document.querySelector('input')!.value).toMatch(/^\d{6}$/)
  const fillArgs = fake.scriptCalls.find((c) => (c.args?.[0] as { mode: string }).mode === 'fill')!
  expect(fillArgs.target).toEqual({ tabId: 7, documentIds: ['doc-0'] })
  expect((fillArgs.args?.[0] as { autoSubmit: boolean }).autoSubmit).toBe(false)
})

it('chip-fill maps failures to locked, not-found, look-alike and failed', async () => {
  expect(await chip({ t: 'chip-fill', id: 'nope' })).toEqual({ ok: true, value: 'not-found' })
  expect(await chip({ t: 'chip-fill', id: 'gone' })).toEqual({ ok: true, value: 'not-found' })
  fake.addTab({ id: 7, url: 'http://insecure.test/', windowId: 1 })
  expect(await chip({ t: 'chip-fill', id: 'bound' })).toEqual({ ok: true, value: 'failed' })
  fake.addTab({ id: 7, url: URL, windowId: 1 })
  await lock()
  expect(await chip({ t: 'chip-fill', id: 'bound' })).toEqual({ ok: true, value: 'locked' })
  expect(await chip({ t: 'chip-fill' })).toEqual({ ok: false, error: 'bad-request' })
})

it('a frame with an unknown top-level address is refused', async () => {
  fake.addTab({ id: 7, url: undefined, windowId: 1 })
  expect(await chip({ t: 'chip-fill', id: 'bound' }, { ...SENDER, frameId: 3 })).toEqual({ ok: true, value: 'failed' })
})

const parkedId = () => (fake.session.get('chipConfirm') as { parkId: string }).parkId
const confirm = (parkId: string) => fake.send({ t: 'confirm-chip-fill', parkId }, PAGE_SENDER)
const pickLoose = async () => {
  expect(await chip({ t: 'chip-fill', id: 'loose' })).toEqual({ ok: true, value: 'needs-confirm' })
  return parkedId()
}

it('an unbound account is parked and an extension window opens; nothing is filled', async () => {
  const id = await pickLoose()
  expect(document.querySelector('input')!.value).toBe('')
  expect(fake.scriptCalls.filter((c) => (c.args?.[0] as { mode: string }).mode === 'fill')).toHaveLength(0)
  expect(fake.created.windows).toHaveLength(1)
  expect(fake.created.windows[0].url).toContain(`#confirm-chip/${id}`)
  expect(await fake.send({ t: 'get-chip-confirm', parkId: id }, PAGE_SENDER)).toEqual({
    ok: true,
    value: { host: 'examp1e.com', issuer: 'Zeta', name: 'loose@example.com', topLevel: true, tabId: expect.any(Number), accountId: expect.any(String) },
  })
})

it('a bound account still fills in the page', async () => {
  expect(await chip({ t: 'chip-fill', id: 'bound' })).toEqual({ ok: true, value: 'filled' })
  expect(fake.created.windows).toHaveLength(0)
})

it('confirm-chip-fill fills once; a second call fails', async () => {
  const id = await pickLoose()
  expect(await confirm(id)).toEqual({ ok: true, value: 'filled' })
  expect(document.querySelector('input')!.value).toMatch(/^\d{6}$/)
  expect((fake.scriptCalls.find((c) => (c.args?.[0] as { mode: string }).mode === 'fill')!.args?.[0] as { autoSubmit: boolean }).autoSubmit).toBe(false)
  document.querySelector('input')!.value = ''
  expect(await confirm(id)).toEqual({ ok: true, value: 'failed' })
  expect(document.querySelector('input')!.value).toBe('')
})

it('an expired, cancelled, wrong or navigated confirmation does not fill', async () => {
  let id = await pickLoose()
  vi.setSystemTime(T0 + 121_000)
  expect(await confirm(id)).toEqual({ ok: true, value: 'failed' })
  vi.setSystemTime(T0)
  id = await pickLoose()
  await fake.send({ t: 'cancel-chip-fill', parkId: id }, PAGE_SENDER)
  expect(await confirm(id)).toEqual({ ok: true, value: 'failed' })
  id = await pickLoose()
  expect(await confirm('other')).toEqual({ ok: true, value: 'failed' })
  fake.addTab({ id: 7, url: 'https://examp1e.com/elsewhere', windowId: 1 })
  expect(await confirm(id)).toEqual({ ok: true, value: 'failed' })
  id = await pickLoose()
  fake.addTab({ id: 7, url: 'https://other.test/login', windowId: 1 })
  expect(await confirm(id)).toEqual({ ok: true, value: 'failed' })
  expect(document.querySelector('input')!.value).toBe('')
})

it('a confirmed fill still runs the look-alike check', async () => {
  await updateAccounts((l) => l.filter((a) => a.id !== 'bound').map((a) => (a.id === 'loose' ? { ...a, issuer: 'Example', sites: ['example.com'] } : a)))
  expect(await confirm(await pickLoose())).toEqual({ ok: true, value: 'lookalike' })
})

it('get, confirm, cancel and remember are refused for content scripts and other extensions', async () => {
  const id = await pickLoose()
  for (const msg of [
    { t: 'get-chip-confirm', parkId: id },
    { t: 'confirm-chip-fill', parkId: id },
    { t: 'cancel-chip-fill', parkId: id },
    { t: 'remember-chip-site', tabId: 7, accountId: 'loose' },
  ]) {
    expect(await chip(msg)).toBeUndefined()
    expect(await fake.send(msg, { ...PAGE_SENDER, id: 'other-extension' })).toBeUndefined()
  }
  expect(await chip({ t: 'chip-remember', id: 'loose' })).toBeUndefined()
  expect(fake.session.get('chipConfirm')).toBeTruthy()
})

it('remember-site is agreed only after a confirmed fill of that tab, host and account within 2 minutes', async () => {
  const remember = (accountId: string, tabId = 7) => fake.send({ t: 'remember-chip-site', tabId, accountId }, PAGE_SENDER)
  expect(await remember('loose')).toEqual({ ok: true, value: false })
  await chip({ t: 'chip-fill', id: 'bound' })
  expect(await remember('bound')).toEqual({ ok: true, value: false })
  await confirm(await pickLoose())
  expect(await remember('alpha')).toEqual({ ok: true, value: false })
  expect(await remember('loose', 8)).toEqual({ ok: true, value: false })
  vi.setSystemTime(T0 + 121_000)
  expect(await remember('loose')).toEqual({ ok: true, value: false })
  vi.setSystemTime(T0 + 60_000)
  expect(await remember('loose')).toEqual({ ok: true, value: true })
  expect((await readAccounts()).find((a) => a.id === 'loose')?.sites).toEqual(['examp1e.com'])
  expect(await remember('loose')).toEqual({ ok: true, value: false })
})

it('an embedded frame pick is not offered to remember', async () => {
  const frame = { ...SENDER, frameId: 2, url: 'https://examp1e.com/embed' }
  expect(await chip({ t: 'chip-fill', id: 'loose' }, frame)).toEqual({ ok: true, value: 'needs-confirm' })
  expect((await fake.send({ t: 'get-chip-confirm', parkId: parkedId() }, PAGE_SENDER) as { value: { topLevel: boolean } }).value.topLevel).toBe(false)
  await confirm(parkedId())
  expect(await fake.send({ t: 'remember-chip-site', tabId: 7, accountId: 'loose' }, PAGE_SENDER)).toEqual({ ok: true, value: false })
})

it('without document ids (Firefox) the pinned frame must still be the sender page', async () => {
  fake.control.documentIds = false
  expect(await chip({ t: 'chip-fill', id: 'bound' }, { ...SENDER, url: 'https://examp1e.com/elsewhere' })).toEqual({ ok: true, value: 'failed' })
  expect(document.querySelector('input')!.value).toBe('')
  expect(await chip({ t: 'chip-fill', id: 'bound' })).toEqual({ ok: true, value: 'filled' })
  const fillCall = fake.scriptCalls.filter((x) => (x.args?.[0] as { mode: string }).mode === 'fill').at(-1)!
  expect(fillCall.target).toEqual({ tabId: 7, frameIds: [0] })
})

it('chip-open opens the detached window', async () => {
  expect(await chip({ t: 'chip-open' })).toEqual({ ok: true, value: null })
  expect(fake.created.windows).toHaveLength(1)
})
