import { b64, importAesKey, randomBytes, unb64 } from '../crypto/aead'

export class LockedError extends Error {
  override name = 'LockedError'
}
export class OneTimeKeyError extends Error {
  override name = 'OneTimeKeyError'
}

const ONE_TIME_KEY_TTL = 10 * 60_000
export const ONE_TIME_KEYS_ALARM = 'one-time-keys'

type OneTimeKeys = Record<string, { key: string; expiresAt: number }>

let tail: Promise<unknown> = Promise.resolve()

// Every vault write, lock, unlock commit and one-time key operation runs through this queue.
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn)
  tail = run.catch(() => {})
  return run
}

const session = () => chrome.storage.session

export async function lockCount(): Promise<number> {
  return ((await session().get('lockCount')).lockCount as number | undefined) ?? 0
}

const toKey = (raw: string) => importAesKey(unb64(raw), true)
const fromKey = async (key: CryptoKey) => b64(new Uint8Array(await crypto.subtle.exportKey('raw', key)))

export async function sessionKey(): Promise<CryptoKey | null> {
  const { dataKey } = await session().get('dataKey')
  return typeof dataKey === 'string' ? toKey(dataKey) : null
}

export async function requireKey(): Promise<CryptoKey> {
  const key = await sessionKey()
  if (!key) throw new LockedError('vault is locked')
  return key
}

// Call inside serial(). `since` is the lockCount read before the secret was checked.
export async function storeSessionKey(key: CryptoKey, since: number, now: number): Promise<void> {
  if ((await lockCount()) !== since) throw new LockedError('vault locked during unlock')
  await session().set({ dataKey: await fromKey(key), lastActivity: now })
}

// Sets keys to the live entries only and arms an alarm to drop the rest once they expire.
async function saveLiveOneTimeKeys(keys: OneTimeKeys, now: number): Promise<void> {
  const live = Object.fromEntries(Object.entries(keys).filter(([, k]) => k.expiresAt > now))
  const last = Math.max(0, ...Object.values(live).map((k) => k.expiresAt))
  if (!last) {
    await session().remove('oneTimeKeys')
    await chrome.alarms.clear(ONE_TIME_KEYS_ALARM)
    return
  }
  await session().set({ oneTimeKeys: live })
  await chrome.alarms.create(ONE_TIME_KEYS_ALARM, { when: last })
}

// Call inside serial().
export const pruneOneTimeKeys = async (now: number): Promise<void> => saveLiveOneTimeKeys(await oneTimeKeys(), now)

// Call inside serial(). The on-close lock keeps one-time keys so a capture page can still save.
export async function lockNow(keepOneTimeKeys = false): Promise<void> {
  await session().remove(keepOneTimeKeys ? ['dataKey', 'lastActivity'] : ['dataKey', 'lastActivity', 'oneTimeKeys'])
  if (keepOneTimeKeys) await pruneOneTimeKeys(Date.now())
  await session().set({ lockCount: (await lockCount()) + 1 })
}

export const lock = (): Promise<void> => serial(() => lockNow())

// For the background when the last view closes under the on-close rule.
export const lockOnClose = (): Promise<void> => serial(() => lockNow(true))

export const isLocked = async (): Promise<boolean> => !(await session().get('dataKey')).dataKey

export async function restrictSessionStorage(): Promise<void> {
  await session().setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
}

const oneTimeKeys = async (): Promise<OneTimeKeys> =>
  ((await session().get('oneTimeKeys')).oneTimeKeys as OneTimeKeys | undefined) ?? {}

// The key carries its own copy of the data key so a capture page can save after the session key is gone.
export const issueOneTimeKey = (): Promise<string> =>
  serial(async () => {
    const key = await requireKey()
    const token = b64(randomBytes(16))
    const keys = await oneTimeKeys()
    const now = Date.now()
    keys[token] = { key: await fromKey(key), expiresAt: now + ONE_TIME_KEY_TTL }
    await saveLiveOneTimeKeys(keys, now)
    return token
  })

// Call inside serial(). Consumes the token whether or not the caller's work succeeds.
export async function takeOneTimeKey(token: string): Promise<CryptoKey> {
  const now = Date.now()
  const keys = await oneTimeKeys()
  const entry = Object.hasOwn(keys, token) ? keys[token] : undefined
  delete keys[token]
  await saveLiveOneTimeKeys(keys, now)
  if (!entry) throw new OneTimeKeyError('unknown or used one-time key')
  if (entry.expiresAt <= now) throw new OneTimeKeyError('one-time key expired')
  return toKey(entry.key)
}
