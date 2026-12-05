import { argon2id } from 'hash-wasm'

export type Argon2Cost = { m: number; t: number; p: number }

export const KDF_DEFAULT: Argon2Cost = { m: 65536, t: 3, p: 1 }
export const KDF_MAX: Argon2Cost = { m: 262144, t: 10, p: 4 }

export const withinCaps = (c: Argon2Cost): boolean =>
  Number.isInteger(c.m) && Number.isInteger(c.t) && Number.isInteger(c.p) &&
  c.m >= 8 * c.p && c.t >= 1 && c.p >= 1 && c.m <= KDF_MAX.m && c.t <= KDF_MAX.t && c.p <= KDF_MAX.p

export const passwordKey = (password: string, salt: Uint8Array, c: Argon2Cost): Promise<Uint8Array> =>
  argon2id({ password, salt, memorySize: c.m, iterations: c.t, parallelism: c.p, hashLength: 32, outputType: 'binary' })

// The recovery code carries 160 bits, so a fast KDF is enough.
export async function recoveryKey(code: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', code, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('xthenticator recovery slot') },
    base,
    256,
  )
  return new Uint8Array(bits)
}
