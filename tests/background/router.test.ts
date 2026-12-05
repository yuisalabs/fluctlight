import { beforeEach, expect, it, vi } from 'vitest'
import { CONTENT_SENDER, PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { PASSWORD } from '../support/vault'
import { handleRequest, installRouter } from '../../src/background/messages'
import { lockOnClose } from '../../src/vault/session'
import { setupVault } from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

const DRAFT = { kind: 'totp', issuer: 'Example', name: 'a@example.com', secret: btoa('12345678901234567890'), hash: 'SHA-1', digits: 6, period: 30 }

let fake: ReturnType<typeof installChromeFake>
const page = (msg: unknown) => fake.send(msg, PAGE_SENDER)
const accounts = async () => ((await page({ t: 'accounts' })) as { value: (Record<string, unknown> & { id: string })[] }).value

beforeEach(() => {
  fake = installChromeFake()
  installRouter()
})

it('content scripts get no reply for vault and account operations', async () => {
  await setupVault(PASSWORD)
  for (const msg of [{ t: 'accounts' }, { t: 'lock' }, { t: 'add', drafts: [DRAFT] }, { t: 'state' }, { t: 'issue-one-time-key' }]) {
    expect(await fake.send(msg, CONTENT_SENDER)).toBeUndefined()
  }
  expect(await fake.send({ t: 'accounts' }, { ...PAGE_SENDER, id: 'other-extension' })).toBeUndefined()
  expect(fake.session.has('dataKey')).toBe(true)
})

it('rejects unknown and malformed requests', async () => {
  expect(await handleRequest({ t: 'nope' }, PAGE_SENDER)).toEqual({ ok: false, error: 'bad-request' })
  expect(await handleRequest('accounts', PAGE_SENDER)).toEqual({ ok: false, error: 'bad-request' })
  expect(await page({ t: 'setup' })).toEqual({ ok: false, error: 'bad-request' })
  expect(await page({ t: 'trash', ids: 'x' })).toEqual({ ok: false, error: 'bad-request' })
  expect(await page({ t: 'edit', id: 'x', patch: { secret: 'AAAA' } })).toEqual({ ok: false, error: 'bad-request' })
  expect(await page({ t: 'add', drafts: [{ ...DRAFT, secret: '' }] })).toEqual({ ok: false, error: 'bad-request' })
})

it('runs the vault lifecycle and hands out accounts only while unlocked', async () => {
  expect(await page({ t: 'state' })).toMatchObject({ ok: true, value: { hasVault: false, locked: true } })
  expect(await page({ t: 'setup', password: 'short' })).toEqual({ ok: false, error: 'WeakPasswordError' })
  expect(await page({ t: 'setup', password: PASSWORD })).toEqual({ ok: true, value: null })
  expect(await page({ t: 'add', drafts: [DRAFT, DRAFT] })).toEqual({ ok: true, value: { added: 1, duplicates: 1 } })
  const listed = await accounts()
  expect(listed).toHaveLength(1)
  expect(listed[0].secret).toBe(DRAFT.secret)

  expect(await page({ t: 'lock' })).toEqual({ ok: true, value: null })
  expect(await page({ t: 'accounts' })).toEqual({ ok: false, error: 'LockedError' })
  expect(await page({ t: 'unlock', password: 'wrong password' })).toEqual({ ok: false, error: 'BadSecretError' })
  expect(await page({ t: 'unlock', password: PASSWORD })).toEqual({ ok: true, value: null })

  const id = listed[0].id
  expect(await page({ t: 'edit', id, patch: { issuer: ' New ', sites: ['https://www.Example.com/x'] } })).toMatchObject({ ok: true })
  expect(await page({ t: 'edit', id, patch: { digits: 3 } })).toEqual({ ok: false, error: 'AccountEditError' })
  expect(await page({ t: 'trash', ids: [id] })).toMatchObject({ ok: true })
  expect(await page({ t: 'restore', ids: [id] })).toEqual({ ok: true, value: { refused: [] } })
  const [acc] = await accounts()
  expect(acc).toMatchObject({ issuer: 'New', sites: ['example.com'] })
  expect(acc.trashedAt).toBeUndefined()
})

it('empty-trash deletes only the listed trashed accounts', async () => {
  await page({ t: 'setup', password: PASSWORD })
  await page({ t: 'add', drafts: [DRAFT, { ...DRAFT, secret: btoa('another secret here!') }] })
  const ids = (await accounts()).map((a) => a.id)
  await page({ t: 'trash', ids: [ids[0]] })
  await page({ t: 'empty-trash', ids })
  expect((await accounts()).map((a) => a.id)).toEqual([ids[1]])
})

it('hotp next-counter increments atomically', async () => {
  await page({ t: 'setup', password: PASSWORD })
  await page({ t: 'add', drafts: [{ ...DRAFT, kind: 'hotp', counter: 4 }] })
  const [{ id }] = await accounts()
  await Promise.all([page({ t: 'next-counter', id }), page({ t: 'next-counter', id })])
  expect((await accounts())[0].counter).toBe(6)
})

it('one-time key lets the capture page save after the vault locked', async () => {
  await page({ t: 'setup', password: PASSWORD })
  const { value: token } = (await page({ t: 'issue-one-time-key' })) as { value: string }
  await lockOnClose()
  expect(await page({ t: 'add-with-one-time-key', token, drafts: [DRAFT] })).toEqual({ ok: true, value: { added: 1, duplicates: 0 } })
  expect(await page({ t: 'add-with-one-time-key', token, drafts: [DRAFT] })).toEqual({ ok: false, error: 'OneTimeKeyError' })
})

it('records copies and trust into the session history and stamps lastUsedAt', async () => {
  await page({ t: 'setup', password: PASSWORD })
  await page({ t: 'add', drafts: [DRAFT] })
  const [{ id }] = await accounts()
  expect(await page({ t: 'record-copy', accountId: id, url: 'https://login.example.com/x' })).toEqual({ ok: true, value: null })
  await page({ t: 'trust', accountId: id, url: 'https://examp1e.com/' })
  const { value } = (await page({ t: 'history' })) as { value: { hosts: Record<string, unknown>; trust: Record<string, unknown> } }
  expect(value.hosts['login.example.com']).toMatchObject({ copies: { [id]: 1 } })
  expect(value.hosts['examp1e.com']).toMatchObject({ fills: { [id]: 1 } })
  expect(value.trust['examp1e.com']).toMatchObject({ ids: [id] })
  expect((await accounts())[0].lastUsedAt).toEqual(expect.any(Number))
  expect(fake.local.get('usage')).toBeUndefined()
})

it('settings and lock timing go through the background', async () => {
  await page({ t: 'setup', password: PASSWORD })
  expect(await page({ t: 'set-settings', patch: { chip: false } })).toMatchObject({ ok: true, value: { chip: false } })
  expect(await page({ t: 'settings' })).toMatchObject({ ok: true, value: { chip: false, lookalikeWarning: true } })
  expect(await page({ t: 'set-settings', patch: { openMode: 'tab' } })).toEqual({ ok: false, error: 'RangeError' })
  expect(await page({ t: 'set-lock-timing', timing: 'on-close' })).toEqual({ ok: true, value: null })
  expect(await page({ t: 'set-lock-timing', timing: { minutes: 0 } })).toEqual({ ok: false, error: 'RangeError' })
  expect(await page({ t: 'set-lock-timing', timing: 'sometimes' })).toEqual({ ok: false, error: 'bad-request' })
  expect(await page({ t: 'state' })).toMatchObject({ value: { lockTiming: 'on-close', locked: false, hasRecoveryCode: false } })
})

it('the view client unwraps replies and throws the error name', async () => {
  const { send } = await import('../../src/background/client')
  expect(await send({ t: 'state' })).toMatchObject({ hasVault: false })
  await expect(send({ t: 'accounts' })).rejects.toMatchObject({ name: 'LockedError' })
})

it('leaves unknown message types to other listeners', async () => {
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if ((msg as { t?: string }).t === 'offscreen-thing') {
      reply('handled elsewhere')
      return true
    }
    return false
  })
  expect(await page({ t: 'offscreen-thing' })).toBe('handled elsewhere')
  expect(await page({ t: 'nope' })).toBeUndefined()
})

it('record-copy still records the copy when the vault locked', async () => {
  await page({ t: 'setup', password: PASSWORD })
  await page({ t: 'add', drafts: [DRAFT] })
  const [{ id }] = await accounts()
  await page({ t: 'lock' })
  expect(await page({ t: 'record-copy', accountId: id, url: 'https://example.com/' })).toEqual({ ok: true, value: null })
  expect(fake.session.get('usage')).toMatchObject({ 'example.com': { copies: { [id]: 1 } } })
})

it('next-counter refuses accounts that are not HOTP', async () => {
  await page({ t: 'setup', password: PASSWORD })
  await page({ t: 'add', drafts: [DRAFT] })
  const [{ id }] = await accounts()
  expect(await page({ t: 'next-counter', id })).toEqual({ ok: false, error: 'bad-request' })
})
