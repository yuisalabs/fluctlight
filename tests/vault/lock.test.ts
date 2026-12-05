import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import { newRecoveryCode } from '../../src/crypto/recovery-code'
import { BadSecretError } from '../../src/crypto/vault-file'
import { LockedError, isLocked, lock } from '../../src/vault/session'
import { NoVaultError, changePassword, commitRecoveryCode, readAccounts, setupVault, updateAccounts } from '../../src/vault/store'
import { unlock, unlockWithRecovery } from '../../src/vault/lock'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

let fake: ReturnType<typeof installChromeFake>
beforeEach(() => {
  fake = installChromeFake()
})

it('unlock without a vault fails', async () => {
  await expect(unlock(PASSWORD)).rejects.toThrow(NoVaultError)
})

describe('with a vault', () => {
  beforeEach(async () => {
    await setupVault(PASSWORD)
    await updateAccounts(() => [account('a')])
    await lock()
  })

  it('wrong password keeps it locked', async () => {
    await expect(unlock('wrong password')).rejects.toThrow(BadSecretError)
    expect(await isLocked()).toBe(true)
  })

  it('right password unlocks', async () => {
    await unlock(PASSWORD)
    expect(await isLocked()).toBe(false)
    expect((await readAccounts()).map((a) => a.id)).toEqual(['a'])
  })

  it('lock clears the session key, last activity and one-time keys, and counts', async () => {
    await unlock(PASSWORD)
    const count = fake.session.get('lockCount') as number
    await lock()
    expect([...fake.session.keys()]).toEqual(['lockCount'])
    expect(fake.session.get('lockCount')).toBe(count + 1)
  })

  it('an unlock in flight when the vault locks stays locked', async () => {
    const pending = unlock(PASSWORD)
    await lock()
    await expect(pending).rejects.toThrow(LockedError)
    expect(await isLocked()).toBe(true)
  })

  it('recovery unlock, then new password; the code keeps working until replaced', async () => {
    await unlock(PASSWORD)
    const code = newRecoveryCode()
    await commitRecoveryCode(code)
    await lock()

    await expect(unlockWithRecovery(newRecoveryCode())).rejects.toThrow(BadSecretError)
    await unlockWithRecovery(code.toLowerCase().replace(/-/g, ' '))
    await changePassword('brand new pw')
    await lock()
    await expect(unlock(PASSWORD)).rejects.toThrow(BadSecretError)
    await unlockWithRecovery(code)

    const next = newRecoveryCode()
    await commitRecoveryCode(next)
    await lock()
    await expect(unlockWithRecovery(code)).rejects.toThrow(BadSecretError)
    await unlockWithRecovery(next)
    await lock()
    await unlock('brand new pw')
  })
})
