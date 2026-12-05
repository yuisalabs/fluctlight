import { attempt, isObject } from './common'
import { tokenDraft } from './freeotp'
import { readJavaStringMap } from './java-serial'
import { FileFailure, registerReader, type Entry } from './registry'
import { gcmOpen, pbkdf2, unlock, utf8 } from './unlock'

const MAX_ITERATIONS = 5_000_000
const HASHES: Record<string, string> = { '1': 'SHA-1', '256': 'SHA-256', '384': 'SHA-384', '512': 'SHA-512' }

const bytesOf = (v: unknown): Uint8Array => {
  if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n))) throw new FileFailure('corrupt')
  return Uint8Array.from(v as number[], (n) => n & 255)
}

type Wrapped = { cipherText: Uint8Array; iv: Uint8Array; tagBytes: number; aad: Uint8Array }

/** EncryptedKey.java: GCM parameters are the DER of SEQUENCE { OCTET STRING iv, INTEGER tagLength }. */
function wrapped(json: string): Wrapped {
  const k = JSON.parse(json)
  if (!isObject(k) || k.mCipher !== 'AES/GCM/NoPadding' || typeof k.mToken !== 'string') throw new FileFailure('corrupt')
  const p = bytesOf(k.mParameters)
  const ivLength = p[3] ?? 0
  if (p[0] !== 0x30 || p[2] !== 0x04 || ivLength < 1 || p.length < 4 + ivLength) throw new FileFailure('corrupt')
  const rest = p.subarray(4 + ivLength)
  const tagBytes = rest[0] === 0x02 && rest[1] === 1 ? rest[2]! : 12
  return { cipherText: bytesOf(k.mCipherText), iv: p.subarray(4, 4 + ivLength), tagBytes, aad: utf8(k.mToken) }
}
const open = (key: Uint8Array, w: Wrapped) => gcmOpen(key, w.iv, w.cipherText, w.aad, w.tagBytes)

registerReader({
  app: 'FreeOTP',
  match: ({ bytes }) => bytes[0] === 0xac && bytes[1] === 0xed && bytes[2] === 0 && bytes[3] === 5,
  read: async ({ bytes }, ask) => {
    const map = readJavaStringMap(bytes)
    const master = JSON.parse(map.get('masterKey') ?? '')
    const iterations = master?.mIterations
    if (!isObject(master) || !Number.isInteger(iterations) || iterations < 1 || typeof master.mAlgorithm !== 'string') throw new FileFailure('corrupt')
    if (iterations > MAX_ITERATIONS) throw new FileFailure('too-expensive')
    const hash = HASHES[/hmacsha(\d+)$/i.exec(master.mAlgorithm)?.[1] ?? '']
    const salt = bytesOf(master.mSalt)
    const masterWrap = wrapped(JSON.stringify(master.mEncryptedKey))
    if (!hash || ![16, 24, 32].includes(salt.length)) throw new FileFailure('corrupt')

    const masterKey = await unlock(ask, async (password) => open(await pbkdf2(utf8(password), salt, iterations, hash, salt.length), masterWrap))
    const entries: Entry[] = []
    for (const [uuid, value] of map) {
      if (uuid === 'masterKey' || uuid.endsWith('-token')) continue
      let secret: Uint8Array | null = null
      try {
        secret = await open(masterKey, wrapped(JSON.parse(value).key))
      } catch {}
      const token = map.get(`${uuid}-token`)
      entries.push(
        secret && token ? attempt(() => tokenDraft({ ...JSON.parse(token), secret: [...secret!] })) : { rejected: 'corrupt' },
      )
    }
    return entries
  },
})
