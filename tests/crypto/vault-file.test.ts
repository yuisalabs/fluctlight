import { describe, expect, it } from 'vitest'
import type { Account } from '../../src/otp/account'
import { b64, generateDataKey, unb64 } from '../../src/crypto/aead'
import { newRecoveryCode } from '../../src/crypto/recovery-code'
import {
  BadSecretError,
  VaultCorruptError,
  VaultFormatError,
  addSlot,
  type KeySlot,
  openVault,
  sealVault,
} from '../../src/crypto/vault-file'

const cost = { m: 256, t: 1, p: 1 }

const account: Account = {
  id: 'a1',
  kind: 'totp',
  issuer: 'Example',
  name: 'me@example.com',
  secret: new Uint8Array([0, 1, 2, 250, 251, 255]),
  hash: 'SHA-1',
  digits: 6,
  period: 30,
  note: '',
  pinned: false,
  sites: [],
  createdAt: 1,
  updatedAt: 2,
  trashedAt: 3,
}

async function setup() {
  const dataKey = await generateDataKey()
  const code = newRecoveryCode()
  const slots = [await addSlot(dataKey, 'password', 'hunter22', cost), await addSlot(dataKey, 'recovery', code)]
  return { dataKey, code, file: await sealVault([account], dataKey, slots) }
}

describe('vault file', () => {
  it('opens with the password and keeps secrets exact', async () => {
    const { file } = await setup()
    expect(file).toMatchObject({ format: 'xthenticator-vault', version: 1, count: 1 })
    const opened = await openVault(file, { password: 'hunter22' })
    expect(opened.accounts).toEqual([account])
    expect(opened.accounts[0]!.secret).toBeInstanceOf(Uint8Array)
  })

  it('opens with the recovery code, forgiving input', async () => {
    const { file, code } = await setup()
    const opened = await openVault(file, { recovery: code.toLowerCase().replaceAll('-', ' ') })
    expect(opened.accounts).toEqual([account])
  })

  it('returns a data key that can add a slot', async () => {
    const { file } = await setup()
    const { dataKey } = await openVault(file, { password: 'hunter22' })
    const slot = await addSlot(dataKey, 'password', 'new-pass-1', cost)
    const next = await sealVault([account], dataKey, [slot])
    expect((await openVault(next, { password: 'new-pass-1' })).accounts).toEqual([account])
  })

  it('uses a fresh iv per seal', async () => {
    const { file, dataKey } = await setup()
    const again = await sealVault([account], dataKey, file.keys)
    expect(again.iv).not.toBe(file.iv)
  })

  it('rejects a wrong password and a wrong recovery code', async () => {
    const { file } = await setup()
    await expect(openVault(file, { password: 'nope' })).rejects.toBeInstanceOf(BadSecretError)
    await expect(openVault(file, { recovery: newRecoveryCode() })).rejects.toBeInstanceOf(BadSecretError)
    await expect(openVault(file, { recovery: 'short' })).rejects.toBeInstanceOf(BadSecretError)
  })

  it('rejects a changed body by checksum before trying any key', async () => {
    const { file } = await setup()
    const bytes = atob(file.body).split('')
    bytes[0] = String.fromCharCode(bytes[0]!.charCodeAt(0) ^ 1)
    const bad = { ...file, body: btoa(bytes.join('')) }
    await expect(openVault(bad, { password: 'hunter22' })).rejects.toBeInstanceOf(VaultCorruptError)
  })

  it('rejects a body that matches its checksum but fails authentication', async () => {
    const { file, dataKey } = await setup()
    const other = await sealVault([account], await generateDataKey(), file.keys)
    const spliced = { ...file, body: other.body, checksum: other.checksum, iv: other.iv }
    await expect(openVault(spliced, { password: 'hunter22' })).rejects.toBeInstanceOf(VaultCorruptError)
    expect(dataKey).toBeDefined()
  })

  it('rejects password slot costs above the caps without running the KDF', async () => {
    const { file } = await setup()
    for (const over of [{ m: 262145 }, { t: 11 }, { p: 5 }]) {
      const keys = file.keys.map((s) => (s.by === 'password' ? { ...s, ...over } : s))
      const started = performance.now()
      await expect(openVault({ ...file, keys }, { password: 'hunter22' })).rejects.toBeInstanceOf(VaultFormatError)
      expect(performance.now() - started).toBeLessThan(200)
    }
  })

  it('rejects an unknown format or version', async () => {
    const { file } = await setup()
    await expect(openVault({ ...file, version: 2 } as never, { password: 'hunter22' })).rejects.toBeInstanceOf(
      VaultFormatError,
    )
  })

  it('round-trips a large body', async () => {
    const dataKey = await generateDataKey()
    const big = { ...account, secret: new Uint8Array(1_000_000).fill(7) }
    const file = await sealVault([big], dataKey, [await addSlot(dataKey, 'password', 'hunter22', cost)])
    const opened = await openVault(file, { password: 'hunter22' })
    expect(b64(opened.accounts[0]!.secret)).toBe(b64(big.secret))
  })

  it('rejects more than one slot per kind', async () => {
    const { file } = await setup()
    const extra = file.keys[0]!
    await expect(openVault({ ...file, keys: [...file.keys, extra] }, { password: 'hunter22' })).rejects.toBeInstanceOf(
      VaultFormatError,
    )
    await expect(openVault({ ...file, keys: [extra, extra] }, { password: 'hunter22' })).rejects.toBeInstanceOf(
      VaultFormatError,
    )
  })

  it('rejects malformed slots as format errors', async () => {
    const { file } = await setup()
    const [pw, rec] = file.keys as [KeySlot, KeySlot]
    const variants: unknown[] = [
      'nope',
      [{ ...pw, salt: '!!!' }, rec],
      [{ ...pw, salt: btoa('short') }, rec],
      [{ ...pw, iv: btoa('short') }, rec],
      [{ ...pw, wrapped: btoa('short') }, rec],
      [{ ...pw, kdf: 'hkdf-sha256' }, rec],
      [{ ...pw, m: 8, p: 2 }, rec],
      [pw, { ...rec, kdf: 'argon2id' }],
      [{ ...pw, by: 'other' }],
    ]
    for (const keys of variants) {
      await expect(openVault({ ...file, keys } as never, { password: 'hunter22' })).rejects.toBeInstanceOf(
        VaultFormatError,
      )
    }
  })

  it('treats tampered wrapped or slot iv as a bad secret', async () => {
    const { file } = await setup()
    const [pw, rec] = file.keys as [KeySlot, KeySlot]
    const flip = (s: string) => {
      const b = unb64(s)
      b[0] = b[0]! ^ 1
      return b64(b)
    }
    for (const bad of [{ ...pw, wrapped: flip(pw.wrapped) }, { ...pw, iv: flip(pw.iv) }]) {
      await expect(openVault({ ...file, keys: [bad, rec] }, { password: 'hunter22' })).rejects.toBeInstanceOf(
        BadSecretError,
      )
    }
  })

  it('reports a bad secret when no slot of the requested kind exists', async () => {
    const { file, code } = await setup()
    const pwOnly = { ...file, keys: file.keys.filter((s) => s.by === 'password') }
    await expect(openVault(pwOnly, { recovery: code })).rejects.toBeInstanceOf(BadSecretError)
  })
})
