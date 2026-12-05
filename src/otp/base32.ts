import { OtpInputError, type OtpKind } from './account'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEAM_KEY_BYTES = 20

export function base32Encode(bytes: Uint8Array): string {
  let out = ''
  let acc = 0
  let bits = 0
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    for (; bits >= 5; bits -= 5) out += ALPHABET[(acc >>> (bits - 5)) & 31]
    acc &= (1 << bits) - 1
  }
  if (bits) out += ALPHABET[(acc << (5 - bits)) & 31]
  return out.padEnd(Math.ceil(out.length / 8) * 8, '=')
}

export function base32Decode(text: string): Uint8Array {
  const s = text.replace(/[\s-]/g, '').toUpperCase().replace(/=+$/, '')
  if (!/^[A-Z2-7]*$/.test(s) || ![0, 2, 4, 5, 7].includes(s.length % 8)) {
    throw new OtpInputError('Not valid Base32')
  }
  const out: number[] = []
  let acc = 0
  let bits = 0
  for (const ch of s) {
    acc = (acc << 5) | ALPHABET.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((acc >>> (bits - 8)) & 255)
      bits -= 8
      acc &= (1 << bits) - 1
    }
  }
  return Uint8Array.from(out)
}

export function hexDecode(text: string): Uint8Array {
  let s = text.replace(/[\s-]/g, '')
  if (!/^[0-9a-f]+$/i.test(s)) throw new OtpInputError('Not valid hexadecimal')
  if (s.length % 2) s = s.endsWith('0') ? s.slice(0, -1) : s + '0'
  return Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16))
}

function base64Decode(text: string): Uint8Array {
  const s = text.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (!/^[A-Za-z0-9+/]+$/.test(s) || s.length % 4 === 1) throw new OtpInputError('Not valid Base64')
  return Uint8Array.from(atob(s.padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
}

function tryRead(fn: () => Uint8Array): Uint8Array | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

const PREFIXES: [RegExp, OtpKind][] = [
  [/^stm-/i, 'steam'],
  [/^(?:blz-|bliz-)/i, 'battle'],
]

export function readSecretText(text: string): { kind?: OtpKind; secret: Uint8Array } {
  const trimmed = text.trim()
  const prefix = PREFIXES.find(([re]) => re.test(trimmed))
  const kind = prefix?.[1]
  const body = prefix ? trimmed.replace(prefix[0], '') : trimmed

  const b32 = tryRead(() => base32Decode(body))
  const candidates =
    kind === 'steam'
      ? [b32, tryRead(() => base64Decode(body))]
      : [b32, tryRead(() => hexDecode(body))]
  const found =
    (kind === 'steam' && candidates.find((c) => c?.length === STEAM_KEY_BYTES)) ||
    candidates.find((c) => c && c.length > 0) ||
    tryRead(() => hexDecode(body))
  if (!found || found.length === 0) throw new OtpInputError('Secret is not valid Base32 or hex')
  return kind ? { kind, secret: found } : { secret: found }
}
