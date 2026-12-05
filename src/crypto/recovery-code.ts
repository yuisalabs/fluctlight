const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += ALPHABET[(acc >> bits) & 31]
    }
    acc &= (1 << bits) - 1
  }
  return out.match(/.{4}/g)!.join('-')
}

export const cleanRecoveryInput = (input: string): string => input.replace(/[\s-]/g, '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0')

export function normalizeRecoveryCode(input: string): string | null {
  const s = cleanRecoveryInput(input)
  return /^[0-9A-HJKMNP-TV-Z]{32}$/.test(s) ? s : null
}

// Expects a normalized code.
export function recoveryCodeBytes(normalized: string): Uint8Array {
  const out = new Uint8Array(20)
  let bits = 0
  let acc = 0
  let i = 0
  for (const ch of normalized) {
    acc = (acc << 5) | ALPHABET.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out[i++] = (acc >> bits) & 255
      acc &= (1 << bits) - 1
    }
  }
  return out
}
