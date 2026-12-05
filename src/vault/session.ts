import { b64, importAesKey, randomBytes, unb64 } from '../crypto/aead'

export class LockedError extends Error {
  override name = 'LockedError'
}
export class OneTimeKeyError extends Error {
  override name = 'OneTimeKeyError'
}

const ONE_TIME_KEY_TTL = 10 * 60_000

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

export async function lockNow(): Promise<void> {
  await session().remove(['dataKey', 'lastActivity', 'oneTimeKeys'])
  await session().set({ lockCount: (await lockCount()) + 1 })
}

export const lock = (): Promise<void> => serial(lockNow)

export const isLocked = async (): Promise<boolean> => !(await session().get('dataKey')).dataKey

const oneTimeKeys = async (): Promise<OneTimeKeys> =>
  ((await session().get('oneTimeKeys')).oneTimeKeys as OneTimeKeys | undefined) ?? {}

// The key carries its own copy of the data key so a capture page can save after the session key is gone.
export const issueOneTimeKey = (): Promise<string> =>
  serial(async () => {
    const key = await requireKey()
    const token = b64(randomBytes(16))
    const keys = await oneTimeKeys()
    const now = Date.now()
    for (const [t, k] of Object.entries(keys)) if (k.expiresAt <= now) delete keys[t]
    keys[token] = { key: await fromKey(key), expiresAt: now + ONE_TIME_KEY_TTL }
    await session().set({ oneTimeKeys: keys })
    return token
  })

// Call inside serial(). Consumes the token whether or not the caller's work succeeds.
export async function takeOneTimeKey(token: string): Promise<CryptoKey> {
  const keys = await oneTimeKeys()
  const entry = Object.hasOwn(keys, token) ? keys[token] : undefined
  if (!entry) throw new OneTimeKeyError('unknown or used one-time key')
  delete keys[token]
  await session().set({ oneTimeKeys: keys })
  if (entry.expiresAt <= Date.now()) throw new OneTimeKeyError('one-time key expired')
  return toKey(entry.key)
}
