import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { argon2id, scrypt } from 'hash-wasm'
import { base32Decode } from '../src/otp/base32'

export const PASSWORD = 'correct horse battery'
const dir = join(import.meta.dirname, '..', 'tests', 'fixtures')
const put = (name: string, data: Uint8Array) => writeFileSync(join(dir, name), data)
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

// FreeOTP 2: ObjectOutputStream of the tokenBackup preferences (a HashMap), keys wrapped with a PBKDF2-derived
// master key as in MasterKey.java / EncryptedKey.java / TokenPersistence.java.
const signed = (b: Uint8Array) => [...b].map((x) => (x > 127 ? x - 256 : x))
const javaString = (s: string) => {
  const b = Buffer.from(s)
  return Buffer.concat([Buffer.from([0x74, b.length >> 8, b.length & 255]), b])
}
const int32 = (n: number) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
const classHeader = (name: string, uid: string, flags: number, fields: Buffer) =>
  Buffer.concat([Buffer.from([0x72, 0, name.length]), Buffer.from(name), Buffer.from(uid, 'hex'), Buffer.from([flags]), fields])
const booleanDesc = classHeader('java.lang.Boolean', 'cd207280d59cfaee', 0x02, Buffer.concat([Buffer.from([0, 1, 0x5a, 0, 5]), Buffer.from('value'), Buffer.from([0x78, 0x70])]))
const javaBoolean = (v: boolean, handleOfDesc?: number) =>
  Buffer.concat([Buffer.from([0x73]), handleOfDesc === undefined ? booleanDesc : Buffer.concat([Buffer.from([0x71]), int32(0x7e0000 + handleOfDesc)]), Buffer.from([v ? 1 : 0])])

function javaHashMap(entries: [string, string | boolean][]) {
  const mapDesc = classHeader(
    'java.util.HashMap',
    '0507dac1c31660d1',
    0x03,
    Buffer.concat([Buffer.from([0, 2, 0x46, 0, 10]), Buffer.from('loadFactor'), Buffer.from([0x49, 0, 9]), Buffer.from('threshold'), Buffer.from([0x78, 0x70])]),
  )
  // Handles: map class (0), map (1), then every string and the Boolean class and objects in write order.
  let handle = 2
  let booleanDescHandle: number | undefined
  const body = entries.flatMap(([k, v]) => {
    handle++
    if (typeof v === 'string') return (handle++, [javaString(k), javaString(v)])
    const first = booleanDescHandle === undefined
    if (first) booleanDescHandle = handle++
    handle++
    return [javaString(k), javaBoolean(v, first ? undefined : booleanDescHandle)]
  })
  return Buffer.concat([
    Buffer.from([0xac, 0xed, 0, 5, 0x73]),
    mapDesc,
    Buffer.from([0x3f, 0x40, 0, 0]),
    int32(12),
    Buffer.from([0x77, 8]),
    int32(16),
    int32(entries.length),
    ...body,
    Buffer.from([0x78]),
  ])
}

const FOTP_ITERATIONS = 1000
const fotpSalt = fill(32, 21)
const fotpMaster = fill(32, 31)
const fotpDerived = pbkdf2Sync(PASSWORD, fotpSalt, FOTP_ITERATIONS, 32, 'sha512')
const gcmParameters = (iv: Uint8Array) => Buffer.concat([Buffer.from([0x30, 0x11, 0x04, 0x0c]), iv, Buffer.from([0x02, 0x01, 0x10])])
async function wrapKey(wrapper: Uint8Array, plain: Uint8Array, seed: number) {
  const iv = fill(12, seed)
  const k = await crypto.subtle.importKey('raw', wrapper, 'AES-GCM', false, ['encrypt'])
  const sealedKey = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from('AES') }, k, plain))
  return { mCipherText: signed(sealedKey), mParameters: signed(gcmParameters(iv)), mCipher: 'AES/GCM/NoPadding', mToken: 'AES' }
}
const masterJson = (iterations: number) => ({
  mEncryptedKey: null as unknown,
  mAlgorithm: 'PBKDF2withHmacSHA512',
  mIterations: iterations,
  mSalt: signed(fotpSalt),
})
const token = (o: Record<string, unknown>) => ({ algo: 'SHA1', counter: 0, digits: 6, period: 30, type: 'TOTP', lock: false, ...o })
const fotpAccounts = [
  { uuid: '11111111-aaaa-4aaa-8aaa-000000000001', secret: 'JBSWY3DPEHPK3PXP', token: token({ issuerExt: 'Example', issuerInt: 'Example', label: 'alice@example.com' }) },
  { uuid: '11111111-aaaa-4aaa-8aaa-000000000002', secret: 'GEZDGNBVGY3TQOJQ', token: token({ issuerExt: 'Bank', issuerInt: 'Bank', label: 'bob', type: 'HOTP', counter: 4, digits: 8, algo: 'SHA256' }) },
  { uuid: '11111111-aaaa-4aaa-8aaa-000000000003', secret: 'MFRGGZDFMZTWQ2LK', token: token({ issuerExt: 'Steam', issuerInt: 'Steam', label: 'gabe', digits: 5 }) },
  { uuid: '11111111-aaaa-4aaa-8aaa-000000000004', secret: 'JBSWY3DPEHPK3PXP', token: token({ issuerExt: 'Odd', issuerInt: 'Odd', label: 'sha3', algo: 'MD5' }) },
]
const fotpEntries: [string, string | boolean][] = []
for (const [i, a] of fotpAccounts.entries()) {
  const key = await wrapKey(fotpMaster, base32Decode(a.secret), 100 + i)
  fotpEntries.push([a.uuid, JSON.stringify({ key: JSON.stringify(key) })], [`${a.uuid}-token`, JSON.stringify(a.token)])
}
// A token whose master-key entry exists without token data, and booleans the app keeps next to the tokens.
fotpEntries.push(['11111111-aaaa-4aaa-8aaa-000000000009', JSON.stringify({ key: JSON.stringify(await wrapKey(fotpMaster, base32Decode('JBSWY3DPEHPK3PXP'), 120)) })])
fotpEntries.push(['restored', true], ['migrated', false])
const withMaster = async (iterations: number): Promise<[string, string | boolean][]> => [
  ['masterKey', JSON.stringify({ ...masterJson(iterations), mEncryptedKey: await wrapKey(fotpDerived, fotpMaster, 130) })],
  ...fotpEntries,
]
put('freeotp2-backup.xml', javaHashMap(await withMaster(FOTP_ITERATIONS)))
put('freeotp2-expensive.xml', javaHashMap(await withMaster(5_000_001)))

// 2FA Authenticator: PBKDF2-SHA-256 over the NFKC password, payload `v1.<iv>.<ciphertext>` (src/utils/crypto.ts, backup-file.ts).
const tfaSalt = fill(16, 41)
const tfaKey = pbkdf2Sync(PASSWORD.normalize('NFKC'), tfaSalt, 1000, 32, 'sha256')
const tfaIv = fill(12, 42)
const tfaPlain = read('2fa-authenticator-plain.json')
const tfaSealed = await seal(tfaKey, tfaIv, Buffer.from(JSON.stringify(tfaPlain.accounts)))
write('2fa-authenticator-encrypted.json', {
  format: 'authenticator-encrypted-backup',
  v: 1,
  kdf: 'PBKDF2-SHA256',
  iterations: 1000,
  salt: b64(tfaSalt),
  exportDate: '2026-01-01T00:00:00.000Z',
  data: `v1.${b64(tfaIv)}.${b64(Buffer.concat([tfaSealed.data, tfaSealed.tag]))}`,
})

// Authenticator extension: CryptoJS.AES.encrypt(text, passphrase) is the OpenSSL format, base64("Salted__" + salt + AES-256-CBC),
// key and IV from EVP_BytesToKey with MD5 (src/models/encryption.ts, import.ts, storage.ts).
function cryptoJs(text: string, passphrase: string, seed: number) {
  const salt = Buffer.from(fill(8, seed))
  let block = Buffer.alloc(0)
  let derived = Buffer.alloc(0)
  while (derived.length < 48) {
    block = createHash('md5').update(Buffer.concat([block, Buffer.from(passphrase), salt])).digest()
    derived = Buffer.concat([derived, block])
  }
  const cipher = createCipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32, 48))
  return Buffer.concat([Buffer.from('Salted__'), salt, cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
}
const extPlain = read('authenticator-ext-plain.json') as Record<string, Record<string, unknown>>
const extEntries = Object.values(extPlain)
const typeNames = ['', 'totp', 'hotp', 'battle', 'steam', 'hex', 'hhex']
const storageItem = (e: Record<string, unknown>) => ({ ...e, type: typeNames.includes(String(e.type)) ? e.type : 'totp', encrypted: true, dataType: 'OTPStorage', keyId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })

// v1 (per-entry secrets, passphrase = password) and v2 (`key.enc` holds a random key, passphrase = its hex).
const extV1 = Object.fromEntries(extEntries.map((e, i) => [e.hash, { ...e, encrypted: true, secret: cryptoJs(String(e.secret), PASSWORD, 60 + i) }]))
write('authenticator-ext-v1.json', extV1)
const v2Passphrase = Buffer.from('fixture-master-key').toString('hex')
const lowCostHash = (value: string) =>
  argon2id({ password: value, salt: fill(16, 5), memorySize: 64, iterations: 1, parallelism: 1, hashLength: 32, outputType: 'encoded' })
write('authenticator-ext-v2.json', {
  key: { enc: cryptoJs('fixture-master-key', PASSWORD, 80), hash: await lowCostHash(v2Passphrase) },
  ...Object.fromEntries(extEntries.map((e, i) => [e.hash, { ...e, encrypted: true, secret: cryptoJs(String(e.secret), v2Passphrase, 90 + i) }])),
})

// v3: a Key record (argon2id of the password with the app's fixed parameters, then a hash of that hash) and EncOTPStorage entries.
const keyId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const keySalt = 'fixture-salt-0001'
const derived = await argon2id({ password: PASSWORD, salt: Buffer.from(keySalt), memorySize: 19456, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'encoded' })
const v3Passphrase = derived.split('$')[5]!
write('authenticator-ext-v3.json', {
  [keyId]: { dataType: 'Key', id: keyId, salt: keySalt, hash: await lowCostHash(v3Passphrase), version: 3 },
  ...Object.fromEntries(
    extEntries.map((e, i) => [e.hash, { dataType: 'EncOTPStorage', keyId, index: e.index, data: cryptoJs(JSON.stringify(storageItem(e)), v3Passphrase, 100 + i) }]),
  ),
})
