import { pbkdf2Sync } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrypt } from 'hash-wasm'

export const PASSWORD = 'correct horse battery'
const dir = join(import.meta.dirname, '..', 'tests', 'fixtures')
const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2))
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const fill = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (seed + i * 7) & 255)

async function seal(key: Uint8Array, iv: Uint8Array, plain: Uint8Array) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt'])
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, plain))
  return { data: out.slice(0, -16), tag: out.slice(-16) }
}

// Aegis: master key wrapped per slot, scrypt for password slots (docs/vault.md).
const master = fill(32, 1)
const scryptKey = (password: string, salt: Uint8Array) =>
  scrypt({ password, salt, costFactor: 1024, blockSize: 8, parallelism: 1, hashLength: 32, outputType: 'binary' })

async function slot(type: number, uuid: string, key: Uint8Array, seed: number, extra: Record<string, unknown> = {}) {
  const nonce = fill(12, seed)
  const { data, tag } = await seal(key, nonce, master)
  return { type, uuid, key: hex(data), key_params: { nonce: hex(nonce), tag: hex(tag) }, ...extra }
}
const passwordSlot = async (password: string, uuid: string, seed: number) => {
  const salt = fill(32, seed)
  return slot(1, uuid, await scryptKey(password, salt), seed, { n: 1024, r: 8, p: 1, salt: hex(salt), repaired: true })
}

const aegisDb = Buffer.from(JSON.stringify(read('aegis-plain.json').db))
const dbNonce = fill(12, 90)
const sealedDb = await seal(master, dbNonce, aegisDb)
write('aegis-encrypted.json', {
  version: 1,
  header: {
    slots: [
      await slot(2, '00000000-0000-4000-8000-0000000000b1', fill(32, 50), 50),
      await passwordSlot('another password', '00000000-0000-4000-8000-0000000000a1', 60),
      await passwordSlot(PASSWORD, '00000000-0000-4000-8000-0000000000a2', 70),
    ],
    params: { nonce: hex(dbNonce), tag: hex(sealedDb.tag) },
  },
  db: Buffer.from(sealedDb.data).toString('base64'),
})

// 2FAS: "data:salt:iv" in Base64, PBKDF2-SHA-256 x 10000, AES-GCM with the tag appended (BackupCipherImpl).
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const twofasSalt = fill(256, 3)
const twofasKey = pbkdf2Sync(PASSWORD, twofasSalt, 10_000, 32, 'sha256')
async function twofasSeal(plain: string, seed: number) {
  const iv = fill(12, seed)
  const { data, tag } = await seal(twofasKey, iv, Buffer.from(plain))
  return `${b64(Buffer.concat([data, tag]))}:${b64(twofasSalt)}:${b64(iv)}`
}
const twofas = read('2fas-plain.2fas')
write('2fas-encrypted.2fas', {
  ...twofas,
  services: [],
  servicesEncrypted: await twofasSeal(JSON.stringify(twofas.services), 11),
  reference: await twofasSeal('xthenticator fixture reference', 12),
})
