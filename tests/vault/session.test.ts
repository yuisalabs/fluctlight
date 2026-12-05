import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Account } from '../../src/otp/account'
import { installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import { LockedError, OneTimeKeyError, issueOneTimeKey, lock } from '../../src/vault/session'
import { readAccounts, setupVault, updateAccountsWithOneTimeKey } from '../../src/vault/store'
import { unlock } from '../../src/vault/lock'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

const T0 = 1_000_000
const add = (id: string) => (list: Account[]) => [...list, account(id)]

beforeEach(async () => {
  installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  await setupVault(PASSWORD)
})
afterEach(() => {
  vi.useRealTimers()
})

it('needs an unlocked vault to issue', async () => {
  await lock()
  await expect(issueOneTimeKey()).rejects.toThrow(LockedError)
})

it('is single use', async () => {
  const token = await issueOneTimeKey()
  await updateAccountsWithOneTimeKey(token, add('a'))
  await expect(updateAccountsWithOneTimeKey(token, add('b'))).rejects.toThrow(OneTimeKeyError)
  expect((await readAccounts()).map((a) => a.id)).toEqual(['a'])
})

it('works until just before 10 minutes and expires at 10', async () => {
  const early = await issueOneTimeKey()
  const late = await issueOneTimeKey()
  vi.setSystemTime(T0 + 10 * 60_000 - 1)
  await updateAccountsWithOneTimeKey(early, add('a'))
  vi.setSystemTime(T0 + 10 * 60_000)
  await expect(updateAccountsWithOneTimeKey(late, add('b'))).rejects.toThrow(OneTimeKeyError)
})

it('is revoked by lock', async () => {
  const token = await issueOneTimeKey()
  await lock()
  await expect(updateAccountsWithOneTimeKey(token, add('a'))).rejects.toThrow(OneTimeKeyError)
})

it('two concurrent redeems: exactly one succeeds', async () => {
  const token = await issueOneTimeKey()
  const results = await Promise.allSettled([
    updateAccountsWithOneTimeKey(token, add('a')),
    updateAccountsWithOneTimeKey(token, add('b')),
  ])
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(OneTimeKeyError)
  expect(await readAccounts()).toHaveLength(1)
})

it('saves without the session key', async () => {
  const token = await issueOneTimeKey()
  await chrome.storage.session.remove('dataKey')
  await updateAccountsWithOneTimeKey(token, add('a'))
  await unlock(PASSWORD)
  expect((await readAccounts()).map((a) => a.id)).toEqual(['a'])
})
