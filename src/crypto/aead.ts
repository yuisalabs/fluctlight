export const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b))
export const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n))

export const sha256Hex = async (b: Uint8Array): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('')

// Extractable so the data key can be wrapped again by new slots.
export const generateDataKey = (): Promise<CryptoKey> =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])

export const importAesKey = (raw: Uint8Array, extractable = false): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', extractable, ['encrypt', 'decrypt'])

export async function encrypt(key: CryptoKey, plain: Uint8Array): Promise<{ iv: Uint8Array; data: Uint8Array }> {
  const iv = randomBytes(12)
  return { iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)) }
}

export async function decrypt(key: CryptoKey, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data))
}
