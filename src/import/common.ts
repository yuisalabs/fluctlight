import { FIXED_PARAMS, OtpInputError, type AccountDraft, type OtpHash, type OtpKind } from '../otp/account'
import { readSecretText } from '../otp/base32'
import { parseOtpUri } from '../otp/uri'
import { normalizeGroup } from '../accounts/validate'
import { normalizeSites } from '../accounts/sites'
import type { Entry, ImportFailure } from './registry'

export class Bad extends Error {
  override name = 'Bad'
  constructor(readonly reason: ImportFailure) {
    super(reason)
  }
}

export const reasonOf = (e: unknown): ImportFailure =>
  e instanceof Bad ? e.reason : e instanceof OtpInputError && e.message.startsWith('Unsupported') ? 'unsupported' : 'bad-field'

export function attempt(fn: () => AccountDraft): Entry {
  try {
    return fn()
  } catch (e) {
    return { rejected: reasonOf(e) }
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

export function num(v: unknown, dflt: number): number {
  if (v === undefined || v === null || v === '') return dflt
  return typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN
}

const HASHES: Record<string, OtpHash> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }

export function hashOf(v: unknown): OtpHash {
  if (v === undefined || v === null || v === '') return 'SHA-1'
  const h = HASHES[String(v).toUpperCase().replace('-', '')]
  if (!h) throw new Bad('unsupported')
  return h
}

export type Fields = {
  kind?: OtpKind
  issuer?: string
  name?: string
  secret: Uint8Array | string
  hash?: OtpHash
  digits?: number
  period?: number
  counter?: number
  group?: string
  note?: string
  pinned?: boolean
  sites?: string[]
}

export function draftOf(f: Fields): AccountDraft {
  const read = typeof f.secret === 'string' ? readSecretText(f.secret) : { secret: f.secret }
  const kind = ('kind' in read ? read.kind : undefined) ?? f.kind ?? 'totp'
  const base = { issuer: f.issuer ?? '', name: f.name ?? '', secret: read.secret }
  const draft: AccountDraft =
    kind === 'steam' || kind === 'battle'
      ? { kind, ...base, ...FIXED_PARAMS[kind] }
      : { kind, ...base, hash: f.hash ?? 'SHA-1', digits: f.digits ?? 6, period: f.period ?? 30 }
  if (kind === 'hotp') draft.counter = f.counter ?? 0
  if (f.group) draft.group = f.group
  if (f.note) draft.note = f.note
  if (f.pinned) draft.pinned = true
  if (f.sites?.length) draft.sites = f.sites
  return draft
}

export function finalize(d: AccountDraft): AccountDraft {
  if (d.secret.length === 0) throw new Bad('bad-field')
  const out: AccountDraft = { ...d, issuer: d.issuer.trim(), name: d.name.trim() }
  if (d.kind === 'totp' || d.kind === 'hotp') {
    const ok = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max
    if (!ok(d.digits, 6, 10) || !ok(d.period, 1, 3600)) throw new Bad('bad-field')
    if (d.kind === 'hotp' && !ok(d.counter ?? 0, 0, Number.MAX_SAFE_INTEGER)) throw new Bad('bad-field')
  }
  const group = normalizeGroup(d.group)
  if (group) out.group = group
  else delete out.group
  if (d.sites) out.sites = normalizeSites(d.sites)
  return out
}

export const fromUri = (uri: string) => attempt(() => parseOtpUri(uri))
