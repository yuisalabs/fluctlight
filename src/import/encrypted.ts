import { scrypt } from 'hash-wasm'
import { unb64 } from '../crypto/aead'
import { isObject } from './common'
import { FileFailure, registerReader } from './registry'
import { concat, gcmOpen, hexField, pbkdf2, readInner, unlock, utf8 } from './unlock'

const MAX_SLOTS = 8
const MAX_SCRYPT_BYTES = 128 * 2 ** 20
const MAX_SCRYPT_WORK = 2 ** 25
const posInt = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new FileFailure('corrupt')
  return v
}

type Slot = { salt: Uint8Array; n: number; r: number; p: number; nonce: Uint8Array; key: Uint8Array }

function passwordSlots(raw: unknown[]): Slot[] {
  if (raw.length > MAX_SLOTS) throw new FileFailure('too-expensive')
  let work = 0
  const slots = raw.filter((s) => isObject(s) && s.type === 1).map((s) => {
    const o = s as Record<string, unknown>
    const [n, r, p] = [posInt(o.n), posInt(o.r), posInt(o.p)]
    work += n * r * p
    if (128 * r * (n + p) > MAX_SCRYPT_BYTES || work > MAX_SCRYPT_WORK) throw new FileFailure('too-expensive')
    if (n < 2 || !Number.isInteger(Math.log2(n))) throw new FileFailure('corrupt')
    const params = o.key_params as Record<string, unknown> | undefined
    if (!isObject(params)) throw new FileFailure('corrupt')
    return { salt: hexField(o.salt, 32), n, r, p, nonce: hexField(params.nonce, 12), key: concat(hexField(o.key, 32), hexField(params.tag, 16)) }
  })
  if (!slots.length) throw new FileFailure('corrupt')
  return slots
}

registerReader({
  app: 'Aegis',
  match: ({ json }) => isObject(json) && isObject(json.header) && Array.isArray(json.header.slots) && typeof json.db === 'string',
  read: async (f, ask) => {
    const { header, db } = f.json as { header: { slots: unknown[]; params: unknown }; db: string }
    const slots = passwordSlots(header.slots)
    const params = header.params
    if (!isObject(params)) throw new FileFailure('corrupt')
    const sealed = concat(unb64(db), hexField(params.tag, 16))
    const nonce = hexField(params.nonce, 12)

    const plain = await unlock(ask, async (password) => {
      for (const s of slots) {
        const key = await scrypt({ password, salt: s.salt, costFactor: s.n, blockSize: s.r, parallelism: s.p, hashLength: 32, outputType: 'binary' })
        const master = await gcmOpen(key, s.nonce, s.key)
        if (master?.length === 32) return gcmOpen(master, nonce, sealed)
      }
      return null
    })
    const content = JSON.parse(new TextDecoder().decode(plain))
    return readInner(f, { version: 1, header: { slots: null, params: null }, db: content }, ask)
  },
})

registerReader({
  app: '2FAS',
  match: ({ json }) => isObject(json) && typeof json.servicesEncrypted === 'string' && json.servicesEncrypted !== '',
  read: async (f, ask) => {
    const file = f.json as Record<string, unknown>
    const parts = (file.servicesEncrypted as string).split(':')
    if (parts.length !== 3) throw new FileFailure('corrupt')
    const [data, salt, iv] = parts.map(unb64) as [Uint8Array, Uint8Array, Uint8Array]
    if (data.length < 16 || !salt.length || !iv.length) throw new FileFailure('corrupt')

    const plain = await unlock(ask, async (password) => gcmOpen(await pbkdf2(utf8(password), salt, 10_000, 'SHA-256', 32), iv, data))
    return readInner(f, { ...file, services: JSON.parse(new TextDecoder().decode(plain)), servicesEncrypted: null }, ask)
  },
})
