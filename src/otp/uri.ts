import { FIXED_PARAMS, OtpInputError, type AccountDraft, type Account, type OtpHash, type OtpKind } from './account'
import { base32Encode, readSecretText } from './base32'

const HASHES: Record<string, OtpHash> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    throw new OtpInputError('Unreadable percent-encoding')
  }
}

function whole(params: Map<string, string>, key: string, min: number, max: number, dflt: number): number {
  const raw = params.get(key)
  if (raw === undefined) return dflt
  const n = Number(raw)
  if (!/^\d+$/.test(raw) || n < min || n > max) throw new OtpInputError(`Invalid ${key}`)
  return n
}

export function parseOtpUri(uri: string): AccountDraft {
  const m = /^otpauth:\/\/([^/?#]*)\/?([^?#]*)\??([^#]*)/i.exec(uri.trim())
  if (!m) throw new OtpInputError('Not an otpauth link')
  const type = decode(m[1]).toLowerCase()
  if (type !== 'totp' && type !== 'hotp' && type !== 'steam') throw new OtpInputError('Unsupported type')

  const params = new Map<string, string>()
  for (const pair of m[3].split('&')) {
    if (!pair) continue
    const i = pair.indexOf('=')
    const key = decode((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' ')).toLowerCase()
    if (!params.has(key)) params.set(key, i < 0 ? '' : decode(pair.slice(i + 1).replace(/\+/g, ' ')))
  }

  const rawLabel = m[2]
  let issuer = ''
  let name: string
  const colon = rawLabel.indexOf(':')
  if (colon >= 0) {
    issuer = decode(rawLabel.slice(0, colon))
    name = decode(rawLabel.slice(colon + 1))
  } else {
    name = decode(rawLabel)
    const i = name.indexOf(':')
    if (i >= 0) [issuer, name] = [name.slice(0, i), name.slice(i + 1)]
  }
  issuer = (params.get('issuer') ?? issuer).trim()
  name = name.trim()

  const secretText = params.get('secret')
  if (!secretText) throw new OtpInputError('Missing secret')
  const { kind: prefixKind, secret } = readSecretText(secretText)

  const rawDigits = params.get('digits')
  const steamLike = type === 'steam' || (type === 'totp' && params.get('encoder')?.toLowerCase() === 'steam') ||
    (type === 'totp' && issuer.toLowerCase() === 'steam' && rawDigits === '5')
  const kind: OtpKind = prefixKind ?? (steamLike ? 'steam' : type)
  if (kind === 'steam' || kind === 'battle') return { kind, issuer, name, secret, ...FIXED_PARAMS[kind] }

  const algo = (params.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '')
  const hash = HASHES[algo]
  if (!hash) throw new OtpInputError('Unsupported algorithm')
  const draft: AccountDraft = {
    kind, issuer, name, secret, hash,
    digits: whole(params, 'digits', 6, 10, 6),
    period: whole(params, 'period', 1, 3600, 30),
  }
  if (kind === 'hotp') draft.counter = whole(params, 'counter', 0, Number.MAX_SAFE_INTEGER, 0)
  return draft
}

export function toOtpUri(acc: Account): string {
  const enc = encodeURIComponent
  // A leading colon keeps a colon in the name from being read as an issuer separator.
  const label = acc.issuer || acc.name.includes(':') ? `${enc(acc.issuer)}:${enc(acc.name)}` : enc(acc.name)
  const b32 = base32Encode(acc.secret).replace(/=+$/, '')
  const q = [`secret=${acc.kind === 'battle' ? 'blz-' : ''}${b32}`]
  if (acc.issuer) q.push(`issuer=${enc(acc.issuer)}`)
  if (acc.kind === 'steam') return `otpauth://steam/${label}?${q.join('&')}`
  if (acc.kind === 'battle') return `otpauth://totp/${label}?${q.join('&')}`
  q.push(`algorithm=${acc.hash.replace('-', '')}`, `digits=${acc.digits}`, `period=${acc.period}`)
  if (acc.kind === 'hotp') q.push(`counter=${acc.counter ?? 0}`)
  return `otpauth://${acc.kind}/${label}?${q.join('&')}`
}
