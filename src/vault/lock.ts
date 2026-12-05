import { openVault } from '../crypto/vault-file'
import { enforceAutoLock } from './autolock'
import { lockCount, serial, storeSessionKey } from './session'
import { NoVaultError, readVaultFile } from './store'

// The KDF runs outside the queue; the lock counter stops a lock during it from being undone.
async function unlockWith(secret: { password: string } | { recovery: string }): Promise<void> {
  const since = await lockCount()
  const file = await readVaultFile()
  if (!file) throw new NoVaultError('no vault')
  const { dataKey } = await openVault(file, secret)
  await serial(async () => {
    const now = Date.now()
    await storeSessionKey(dataKey, since, now)
    await enforceAutoLock(now)
  })
}

export const unlock = (password: string): Promise<void> => unlockWith({ password })

export const unlockWithRecovery = (code: string): Promise<void> => unlockWith({ recovery: code })
