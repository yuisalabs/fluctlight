import { argon2Verify, argon2id, md5 } from 'hash-wasm'
import { unb64 } from '../crypto/aead'
import { isObject } from './common'
import { FileFailure, registerReader, type Entry } from './registry'
import { concat, gcmOpen, hexField, pbkdf2, readInner, unlock, utf8 } from './unlock'

const text = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b)

const MAX_PBKDF2_ITERATIONS = 10_000_000

registerReader({
  app: '2FA Authenticator',
  match: ({ json }) => isObject(json) && json.format === 'authenticator-encrypted-backup',
  read: async (f, ask) => {
    const { iterations, salt, data } = f.json as Record<string, unknown>
    if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1) throw new FileFailure('corrupt')
    if (iterations > MAX_PBKDF2_ITERATIONS) throw new FileFailure('too-expensive')
    const parts = typeof data === 'string' ? data.split('.') : []
    if (typeof salt !== 'string' || parts.length !== 3 || parts[0] !== 'v1') throw new FileFailure('corrupt')
    const [saltBytes, iv, sealed] = [unb64(salt), unb64(parts[1]!), unb64(parts[2]!)]

    const plain = await unlock(ask, async (password) => {
      const key = await pbkdf2(utf8(password.normalize('NFKC')), saltBytes, iterations, 'SHA-256', 32)
      return gcmOpen(key, iv, sealed)
    })
    return readInner(f, { version: '2.0', accounts: JSON.parse(text(plain)) }, ask)
  },
})

const MAX_KEYS = 8
const ARGON_MAX = { memoryKiB: 2 ** 20, passes: 64, lanes: 16 }
const SECRET_SHAPE = /^(?:[a-z2-7]+=*|[0-9a-f]+|(?:blz|bliz|stm)-.+)$/i

type Raw = Record<string, unknown>
type Passphrases = Map<string, string>

/** CryptoJS.AES.encrypt(text, passphrase): OpenSSL "Salted__" container, EVP_BytesToKey (MD5) key and IV, AES-256-CBC. */
async function cryptoJsOpen(encoded: string, passphrase: string): Promise<Uint8Array | null> {
  try {
    const raw = unb64(encoded)
    const salted = text(raw.subarray(0, 8)) === 'Salted__'
    const salt = salted ? raw.subarray(8, 16) : new Uint8Array(0)
    const sealed = salted ? raw.subarray(16) : raw
    const pass = utf8(passphrase)
    const blocks: Uint8Array[] = []
    for (let last = new Uint8Array(0); blocks.length < 3; blocks.push(last)) last = hexField(await md5(concat(last, pass, salt)), 16)
    const d = concat(...blocks)
    const key = await crypto.subtle.importKey('raw', d.subarray(0, 32), 'AES-CBC', false, ['decrypt'])
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: d.subarray(32, 48) }, key, sealed))
  } catch {
    return null
  }
}

/** Refuses hostile argon2 settings in a stored hash before anything is derived. */
function checkArgonCost(encoded: unknown): void {
  const m = /^\$argon2(?:id|i|d)\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(typeof encoded === 'string' ? encoded : '')
  if (!m) throw new FileFailure('corrupt')
  const [memory, passes, lanes] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (memory < 8 * lanes || memory > ARGON_MAX.memoryKiB || passes < 1 || passes > ARGON_MAX.passes || lanes < 1 || lanes > ARGON_MAX.lanes) {
    throw new FileFailure('too-expensive')
  }
}

/** v3 key record: the app hashes the password (fixed argon2id settings) and stores a hash of that hash. */
async function openKeyRecord(key: Raw, password: string): Promise<string | null> {
  if (typeof key.salt !== 'string' || utf8(key.salt).length < 8 || typeof key.hash !== 'string') throw new FileFailure('corrupt')
  const encoded = await argon2id({ password, salt: utf8(key.salt), memorySize: 19456, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'encoded' })
  const passphrase = encoded.split('$')[5]!
  return (await argon2Verify({ password: passphrase, hash: key.hash })) ? passphrase : null
}

/** v2 key: `enc` holds a random key encrypted with the password, `hash` is an argon2 hash of that key's hex. */
async function openOldKey(key: { enc: string; hash: string }, password: string): Promise<string | null> {
  const raw = await cryptoJsOpen(key.enc, password)
  if (!raw) return null
  const passphrase = [...raw].map((b) => b.toString(16).padStart(2, '0')).join('')
  return (await argon2Verify({ password: passphrase, hash: key.hash })) ? passphrase : null
}

async function reveal(e: Raw, pass: Passphrases): Promise<Raw | null> {
  try {
    if (e.dataType === 'EncOTPStorage') {
      const passphrase = typeof e.keyId === 'string' ? pass.get(e.keyId) : undefined
      const raw = typeof e.data === 'string' && passphrase ? await cryptoJsOpen(e.data, passphrase) : null
      const inner = raw && JSON.parse(text(raw))
      return isObject(inner) ? { ...e, ...inner, encrypted: false } : null
    }
    if (e.encrypted !== true) return e
    const passphrase = pass.get('')
    const raw = typeof e.secret === 'string' && passphrase ? await cryptoJsOpen(e.secret, passphrase) : null
    const secret = raw && text(raw)
    return secret && SECRET_SHAPE.test(secret) ? { ...e, secret, encrypted: false } : null
  } catch {
    return null
  }
}

const oldKeyOf = (json: Raw) => {
  const k = isObject(json.key) ? json.key : json
  return typeof k.enc === 'string' && typeof k.hash === 'string' ? { enc: k.enc, hash: k.hash } : undefined
}
const isEncrypted = (v: unknown) => isObject(v) && (v.dataType === 'EncOTPStorage' || v.encrypted === true)

registerReader({
  app: 'Authenticator',
  match: ({ json }) => isObject(json) && !('format' in json) && (oldKeyOf(json) !== undefined || Object.values(json).some(isEncrypted)),
  read: async (f, ask) => {
    const json = f.json as Raw
    const old = oldKeyOf(json)
    const records = Object.entries(json).filter((kv): kv is [string, Raw] => !['key', 'enc', 'hash'].includes(kv[0]) && isObject(kv[1]))
    const entries = records.filter(([, e]) => e.dataType !== 'Key')
    const keys = new Map(records.flatMap(([, e]) => (e.dataType === 'Key' && typeof e.id === 'string' ? [[e.id, e] as const] : [])))
    const keyIds = [...new Set(entries.flatMap(([, e]) => (e.dataType === 'EncOTPStorage' && typeof e.keyId === 'string' ? [e.keyId] : [])))]
    if (keyIds.length > MAX_KEYS) throw new FileFailure('too-expensive')
    const usable = keyIds.filter((id) => keys.has(id))
    if (keyIds.length && !usable.length) throw new FileFailure('corrupt')
    usable.forEach((id) => checkArgonCost(keys.get(id)!.hash))
    if (old) checkArgonCost(old.hash)

    const tryPassword = async (password: string) => {
      const pass: Passphrases = new Map()
      for (const id of usable) {
        const passphrase = await openKeyRecord(keys.get(id)!, password)
        if (passphrase) pass.set(id, passphrase)
      }
      if (usable.length && !pass.size) return null
      if (old) {
        const passphrase = await openOldKey(old, password)
        if (!passphrase) return null
        pass.set('', passphrase)
      } else pass.set('', password)

      const plain: Record<string, Raw> = {}
      let failed = 0
      let opened = 0
      for (const [hash, e] of entries) {
        const r = await reveal(e, pass)
        if (!r) failed++
        else {
          plain[hash] = r
          if (e.encrypted === true || e.dataType === 'EncOTPStorage') opened++
        }
      }
      // Version 1 has no password check of its own: the password is right when something opens.
      if (!old && !usable.length && failed && !opened) return null
      return { plain, failed }
    }

    const { plain, failed } = await unlock(ask, tryPassword)
    const read: Entry[] = Object.keys(plain).length ? await readInner(f, plain, ask) : []
    return [...read, ...Array.from({ length: failed }, (): Entry => ({ rejected: 'corrupt' }))]
  },
})
