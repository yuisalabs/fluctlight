import { describe, expect, it } from 'vitest'
import type { Account } from '../../src/otp/account'
import { generateDataKey } from '../../src/crypto/aead'
import { newRecoveryCode } from '../../src/crypto/recovery-code'
import {
  BadSecretError,
  VaultCorruptError,
  VaultFormatError,
  addSlot,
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
})
