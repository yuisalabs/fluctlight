import { FileFailure, findReader, type AskPassword, type Entry, type ImportFile } from './registry'

export const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0)
  return out
}

/** Fixed-length hex field; anything else means a damaged file. */
export function hexField(v: unknown, bytes: number): Uint8Array {
  if (typeof v !== 'string' || v.length !== bytes * 2 || !/^[0-9a-f]+$/i.test(v)) throw new FileFailure('corrupt')
  return Uint8Array.from(v.match(/../g)!, (h) => parseInt(h, 16))
}

export const utf8 = (s: string) => new TextEncoder().encode(s)

/** null when authentication fails (wrong key or damaged data). */
export async function gcmOpen(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad?: Uint8Array, tagBytes = 16): Promise<Uint8Array | null> {
  try {
    const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt'])
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: tagBytes * 8 }, k, data))
  } catch {
    return null
  }
}

export async function pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number, hash: string, bytes: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash }, base, bytes * 8))
}

/** Asks until `open` accepts a password. A wrong password re-asks with `true`; cancelling reports the file. */
export async function unlock<T>(ask: AskPassword, open: (password: string) => Promise<T | null>): Promise<T> {
  let wrong = false
  for (;;) {
    const password = await ask(wrong)
    if (password === null) throw new FileFailure(wrong ? 'bad-password' : 'needs-password')
    const opened = await open(password)
    if (opened !== null) return opened
    wrong = true
  }
}

/** Hands decrypted content to the plain reader that owns that shape. */
export async function readInner(f: ImportFile, json: unknown, ask: AskPassword): Promise<Entry[]> {
  const inner = { ...f, json }
  const reader = findReader(inner)
  if (!reader) throw new FileFailure('corrupt')
  return reader.read(inner, ask)
}
