import type { Account } from '../otp/account'
import { b64, decrypt, encrypt, importAesKey, randomBytes, sha256Hex, unb64 } from './aead'
import { KDF_DEFAULT, passwordKey, recoveryKey, withinCaps, type Argon2Cost } from './kdf'
import { normalizeRecoveryCode, recoveryCodeBytes } from './recovery-code'

type SlotBase = { salt: string; iv: string; wrapped: string }
export type KeySlot =
  | (SlotBase & { by: 'password'; kdf: 'argon2id'; m: number; t: number; p: number })
  | (SlotBase & { by: 'recovery'; kdf: 'hkdf-sha256' })

export type VaultFile = {
  format: 'xthenticator-vault'
  version: 1
  keys: KeySlot[]
  iv: string
  body: string
  savedAt: number
  count: number
  checksum: string
}

export class BadSecretError extends Error {
  override name = 'BadSecretError'
}
export class VaultCorruptError extends Error {
  override name = 'VaultCorruptError'
}
export class VaultFormatError extends Error {
  override name = 'VaultFormatError'
}

const enc = new TextEncoder()

async function slotKey(slot: KeySlot, secret: string): Promise<CryptoKey | null> {
  const salt = unb64(slot.salt)
  if (slot.by === 'password') return importAesKey(await passwordKey(secret, salt, slot))
  const code = normalizeRecoveryCode(secret)
  return code ? importAesKey(await recoveryKey(recoveryCodeBytes(code), salt)) : null
}

export async function addSlot(
  dataKey: CryptoKey,
  by: KeySlot['by'],
  secret: string,
  cost: Argon2Cost = KDF_DEFAULT,
): Promise<KeySlot> {
  const salt = b64(randomBytes(16))
  const shell: KeySlot =
    by === 'password'
      ? { by, kdf: 'argon2id', salt, ...cost, iv: '', wrapped: '' }
      : { by, kdf: 'hkdf-sha256', salt, iv: '', wrapped: '' }
  const key = await slotKey(shell, secret)
  if (!key) throw new BadSecretError('invalid recovery code')
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey))
  const { iv, data } = await encrypt(key, raw)
  return { ...shell, iv: b64(iv), wrapped: b64(data) }
}

export async function sealVault(accounts: Account[], dataKey: CryptoKey, slots: KeySlot[]): Promise<VaultFile> {
  const plain = enc.encode(JSON.stringify({ accounts: accounts.map((a) => ({ ...a, secret: b64(a.secret) })) }))
  const { iv, data } = await encrypt(dataKey, plain)
  return {
    format: 'xthenticator-vault',
    version: 1,
    keys: slots,
    iv: b64(iv),
    body: b64(data),
    savedAt: Date.now(),
    count: accounts.length,
    checksum: await sha256Hex(data),
  }
}

const sizeOf = (s: unknown): number => {
  try {
    return unb64(s as string).length
  } catch {
    return -1
  }
}

// One password slot and at most one recovery slot, each structurally sound, before any KDF runs.
function checkSlots(keys: unknown): void {
  const bad = () => new VaultFormatError('malformed key slot')
  if (!Array.isArray(keys) || keys.length > 2) throw bad()
  const seen = new Set<string>()
  for (const s of keys as KeySlot[]) {
    const kdf = s?.by === 'password' ? 'argon2id' : s?.by === 'recovery' ? 'hkdf-sha256' : null
    if (!kdf || s.kdf !== kdf || seen.has(s.by)) throw bad()
    seen.add(s.by)
    if (sizeOf(s.salt) < 16 || sizeOf(s.iv) !== 12 || sizeOf(s.wrapped) !== 48) throw bad()
    if (s.by === 'password' && !withinCaps(s)) throw new VaultFormatError('KDF cost out of range')
  }
}

export async function openVault(
  file: VaultFile,
  secret: { password: string } | { recovery: string },
): Promise<{ accounts: Account[]; dataKey: CryptoKey }> {
  if (file.format !== 'xthenticator-vault' || file.version !== 1) throw new VaultFormatError('unsupported vault')
  const data = unb64(file.body)
  if ((await sha256Hex(data)) !== file.checksum) throw new VaultCorruptError('checksum mismatch')
  checkSlots(file.keys)

  const by = 'password' in secret ? 'password' : 'recovery'
  const text = 'password' in secret ? secret.password : secret.recovery
  let raw: Uint8Array | null = null
  for (const slot of file.keys.filter((s) => s.by === by)) {
    const key = await slotKey(slot, text)
    if (!key) break
    try {
      raw = await decrypt(key, unb64(slot.iv), unb64(slot.wrapped))
      break
    } catch {
      continue
    }
  }
  if (!raw) throw new BadSecretError('wrong secret')

  const dataKey = await importAesKey(raw, true)
  return { accounts: await openWithKey(file, dataKey), dataKey }
}

export async function openWithKey(file: VaultFile, dataKey: CryptoKey): Promise<Account[]> {
  try {
    const plain = await decrypt(dataKey, unb64(file.iv), unb64(file.body))
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as {
      accounts: (Omit<Account, 'secret'> & { secret: string })[]
    }
    return parsed.accounts.map((a) => ({ ...a, secret: unb64(a.secret) }))
  } catch {
    throw new VaultCorruptError('body failed authentication')
  }
}
