import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import type { Account } from '../../src/otp/account'
import { newRecoveryCode } from '../../src/crypto/recovery-code'
import { BadSecretError } from '../../src/crypto/vault-file'
import { LockedError, isLocked, lock } from '../../src/vault/session'
import { unlock } from '../../src/vault/lock'
import {
  VaultExistsError,
  VaultWriteError,
  WeakPasswordError,
  changePassword,
  commitRecoveryCode,
  hasRecoveryCode,
  hasVault,
  onVaultChange,
  readAccounts,
  setupVault,
  updateAccounts,
} from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

let fake: ReturnType<typeof installChromeFake>
beforeEach(() => {
  fake = installChromeFake()
})

describe('setupVault', () => {
  it('rejects a password under 8 characters and leaves storage empty', async () => {
    await expect(setupVault('1234567')).rejects.toThrow(WeakPasswordError)
    expect(fake.local.size).toBe(0)
    expect(fake.session.size).toBe(0)
  })

  it('creates an empty unlocked vault with only a password slot', async () => {
    await setupVault(PASSWORD)
    expect(await hasVault()).toBe(true)
    expect(await isLocked()).toBe(false)
    expect(await readAccounts()).toEqual([])
    expect(await hasRecoveryCode()).toBe(false)
  })

  it('refuses to overwrite an existing vault', async () => {
    await setupVault(PASSWORD)
    const before = JSON.stringify(fake.local.get('vault'))
    await expect(setupVault('another password')).rejects.toThrow(VaultExistsError)
    expect(JSON.stringify(fake.local.get('vault'))).toBe(before)
  })

  it('never puts the data key in local storage', async () => {
    await setupVault(PASSWORD)
    const key = fake.session.get('dataKey') as string
    expect(key).toBeTruthy()
    expect(JSON.stringify([...fake.local])).not.toContain(key)
  })
})

describe('accounts', () => {
  beforeEach(() => setupVault(PASSWORD))

  it('reads back what was written, secrets included', async () => {
    await updateAccounts((list) => [...list, account('a')])
    const plain = (a: Account) => ({ ...a, secret: [...a.secret] })
    expect((await readAccounts()).map(plain)).toEqual([plain(account('a'))])
  })

  it('serializes concurrent updates', async () => {
    await Promise.all([
      updateAccounts((list) => [...list, account('a')]),
      updateAccounts((list) => [...list, account('b')]),
    ])
    expect((await readAccounts()).map((a) => a.id).sort()).toEqual(['a', 'b'])
  })

  it('write after lock rejects and leaves stored vault byte-identical', async () => {
    await updateAccounts(() => [account('a')])
    const before = JSON.stringify(fake.local.get('vault'))
    await lock()
    await expect(updateAccounts((list) => [...list, account('b')])).rejects.toThrow(LockedError)
    await expect(readAccounts()).rejects.toThrow(LockedError)
    expect(JSON.stringify(fake.local.get('vault'))).toBe(before)
  })

  it('restores the previous record when the read-back does not match', async () => {
    await updateAccounts(() => [account('a')])
    const before = JSON.stringify(fake.local.get('vault'))
    const set = chrome.storage.local.set
    vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(((items: Record<string, unknown>) =>
      set({ vault: { ...(items.vault as object), count: 99 } })) as typeof set)
    await expect(updateAccounts((list) => [...list, account('b')])).rejects.toThrow(VaultWriteError)
    expect(JSON.stringify(fake.local.get('vault'))).toBe(before)
    expect((await readAccounts()).map((a) => a.id)).toEqual(['a'])
  })

  it('notifies on vault changes until unsubscribed', async () => {
    const cb = vi.fn()
    const off = onVaultChange(cb)
    await updateAccounts(() => [account('a')])
    expect(cb).toHaveBeenCalled()
    off()
    cb.mockClear()
    await updateAccounts(() => [])
    expect(cb).not.toHaveBeenCalled()
  })

  it('notifies when the vault locks', async () => {
    const cb = vi.fn()
    onVaultChange(cb)
    await lock()
    expect(cb).toHaveBeenCalled()
  })
})

describe('changePassword', () => {
  beforeEach(() => setupVault(PASSWORD))

  it('old password stops working, new one works, accounts kept', async () => {
    await updateAccounts(() => [account('a')])
    await changePassword('new password')
    await lock()
    await expect(unlock(PASSWORD)).rejects.toThrow(BadSecretError)
    await unlock('new password')
    expect((await readAccounts()).map((a) => a.id)).toEqual(['a'])
  })

  it('rejects a weak password and needs an unlocked vault', async () => {
    await expect(changePassword('short')).rejects.toThrow(WeakPasswordError)
    await lock()
    await expect(changePassword('new password')).rejects.toThrow(LockedError)
  })
})

describe('commitRecoveryCode', () => {
  beforeEach(() => setupVault(PASSWORD))

  it('adds a recovery slot and replaces an earlier one', async () => {
    await commitRecoveryCode(newRecoveryCode())
    expect(await hasRecoveryCode()).toBe(true)
    await commitRecoveryCode(newRecoveryCode())
    const keys = (fake.local.get('vault') as { keys: { by: string }[] }).keys
    expect(keys.map((k) => k.by).sort()).toEqual(['password', 'recovery'])
  })

  it('fails with LockedError when locked and keeps the old slot', async () => {
    await commitRecoveryCode(newRecoveryCode())
    const before = JSON.stringify(fake.local.get('vault'))
    await lock()
    await expect(commitRecoveryCode(newRecoveryCode())).rejects.toThrow(LockedError)
    expect(JSON.stringify(fake.local.get('vault'))).toBe(before)
  })

  it('rejects a malformed code', async () => {
    await expect(commitRecoveryCode('nope')).rejects.toThrow(BadSecretError)
    expect(await hasRecoveryCode()).toBe(false)
  })
})
