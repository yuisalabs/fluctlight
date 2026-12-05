import { generateDataKey } from '../crypto/aead'
import { addSlot, openWithKey, sealVault, type KeySlot, type VaultFile } from '../crypto/vault-file'
import type { Account } from '../otp/account'
import { enforceAutoLock } from './autolock'
import { MIN_PASSWORD_LENGTH, passwordLongEnough } from './password'
import { lockCount, requireKey, serial, storeSessionKey, takeOneTimeKey } from './session'

export class WeakPasswordError extends Error {
  override name = 'WeakPasswordError'
}
export class VaultExistsError extends Error {
  override name = 'VaultExistsError'
}
export class NoVaultError extends Error {
  override name = 'NoVaultError'
}
export class VaultWriteError extends Error {
  override name = 'VaultWriteError'
}

const local = () => chrome.storage.local

// Chromium hands stored objects back with their keys sorted, so the read-back check must ignore key order.
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x,
  )

export async function readVaultFile(): Promise<VaultFile | undefined> {
  return (await local().get('vault')).vault as VaultFile | undefined
}

async function requireVaultFile(): Promise<VaultFile> {
  const file = await readVaultFile()
  if (!file) throw new NoVaultError('no vault')
  return file
}

function checkPassword(password: string): void {
  if (!passwordLongEnough(password)) throw new WeakPasswordError(`password shorter than ${MIN_PASSWORD_LENGTH}`)
}

// Call inside serial(). Reads the record back and puts the previous one back if it differs.
async function save(file: VaultFile, previous: VaultFile | undefined): Promise<void> {
  await local().set({ vault: file })
  if (canonical(await readVaultFile()) === canonical(file)) return
  if (previous) await local().set({ vault: previous })
  else await local().remove('vault')
  throw new VaultWriteError('vault read-back did not match')
}

export const hasVault = async (): Promise<boolean> => !!(await readVaultFile())

export const hasRecoveryCode = async (): Promise<boolean> =>
  !!(await readVaultFile())?.keys.some((k) => k.by === 'recovery')

export async function setupVault(password: string): Promise<void> {
  checkPassword(password)
  await serial(async () => {
    if (await readVaultFile()) throw new VaultExistsError('vault already exists')
    const since = await lockCount()
    const key = await generateDataKey()
    await save(await sealVault([], key, [await addSlot(key, 'password', password)]), undefined)
    const now = Date.now()
    await storeSessionKey(key, since, now)
    await enforceAutoLock(now)
  })
}

export async function readAccounts(): Promise<Account[]> {
  const key = await requireKey()
  return openWithKey(await requireVaultFile(), key)
}

async function writeAccounts(key: CryptoKey, fn: (list: Account[]) => Account[]): Promise<Account[]> {
  const file = await requireVaultFile()
  const next = fn(await openWithKey(file, key))
  await save(await sealVault(next, key, file.keys), file)
  return next
}

export const updateAccounts = (fn: (list: Account[]) => Account[]): Promise<Account[]> =>
  serial(async () => writeAccounts(await requireKey(), fn))

export const updateAccountsWithOneTimeKey = (token: string, fn: (list: Account[]) => Account[]): Promise<Account[]> =>
  serial(async () => writeAccounts(await takeOneTimeKey(token), fn))

// Proves the session key opens this vault before wrapping it into a new slot.
async function replaceSlot(make: (key: CryptoKey) => Promise<KeySlot>): Promise<void> {
  await serial(async () => {
    const key = await requireKey()
    const file = await requireVaultFile()
    await openWithKey(file, key)
    const slot = await make(key)
    await save({ ...file, keys: [...file.keys.filter((k) => k.by !== slot.by), slot], savedAt: Date.now() }, file)
  })
}

export async function changePassword(newPassword: string): Promise<void> {
  checkPassword(newPassword)
  await replaceSlot((key) => addSlot(key, 'password', newPassword))
}

export const commitRecoveryCode = (code: string): Promise<void> =>
  replaceSlot((key) => addSlot(key, 'recovery', code))

// Fires when the stored vault changes or the vault locks or unlocks.
export function onVaultChange(cb: () => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if ((area === 'local' && 'vault' in changes) || (area === 'session' && 'dataKey' in changes)) cb()
  }
  chrome.storage.onChanged.addListener(listener)
  return () => chrome.storage.onChanged.removeListener(listener)
}
