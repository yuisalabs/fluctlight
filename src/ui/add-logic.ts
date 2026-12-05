import { normalizeGroup } from '../accounts/validate'
import { Bad, finalize } from '../import/common'
import { migrationEntries } from '../import/links'
import type { ImportFailure } from '../import/registry'
import { FIXED_PARAMS, type AccountDraft, type OtpHash } from '../otp/account'
import { readSecretText } from '../otp/base32'
import { parseOtpUri } from '../otp/uri'
import { classifyQr } from '../qr/classify'
import { t, type Key } from './i18n'

export type Reason =
  | ImportFailure
  | 'secret' | 'digits' | 'period' | 'counter' | 'link'
  | 'damaged' | 'no-qr' | 'not-otp' | 'microsoft' | 'image' | 'unreadable'
// file: the failure is about a whole file, not one entry inside it.
export type Failure = { source: string; reason: Reason; app?: string; file?: boolean }
export type Batch = { drafts: AccountDraft[]; failures: Failure[]; capped: boolean }
export type Advanced = { kind: 'totp' | 'hotp'; hash: OtpHash; digits: string; period: string; counter: string }

export const MAX_BATCH = 500
const LINK = /^otpauth(-migration)?:\/\//i

export const isLink = (text: string) => LINK.test(text.trim())
export const mask = (text: string) => text.replace(/([?&](?:secret|data)=)[^&\s]*/gi, '$1•••')

const OTP_ERRORS: [RegExp, Reason][] = [
  [/digits/i, 'digits'],
  [/period/i, 'period'],
  [/counter/i, 'counter'],
  [/secret/i, 'secret'],
  [/unsupported/i, 'unsupported'],
]
const reasonOf = (e: unknown): Reason =>
  e instanceof Bad ? e.reason : (OTP_ERRORS.find(([re]) => re.test(e instanceof Error ? e.message : ''))?.[1] ?? 'link')

function linkResults(text: string): (AccountDraft | Reason)[] {
  const read = (fn: () => AccountDraft) => {
    try {
      return finalize(fn())
    } catch (e) {
      return reasonOf(e)
    }
  }
  if (classifyQr(text) === 'otpauth') return [read(() => parseOtpUri(text))]
  const entries = migrationEntries(text.trim())
  // An empty or undecodable payload cannot be told apart from a cut-off QR: both are "damaged".
  if (!entries.length) return ['damaged']
  return entries.map((e) => ('rejected' in e ? (e.rejected === 'corrupt' ? 'damaged' : e.rejected) : read(() => e)))
}

function collect(items: { source: string; results: (AccountDraft | Reason)[] }[]): Batch {
  const drafts: AccountDraft[] = []
  const failures: Failure[] = []
  for (const { source, results } of items)
    for (const r of results) typeof r === 'string' ? failures.push({ source, reason: r }) : drafts.push(r)
  return { drafts: drafts.slice(0, MAX_BATCH), failures, capped: drafts.length > MAX_BATCH }
}

// Per image: authenticator QRs win; otherwise the image is reported once with the most helpful reason. null texts: unreadable image.
export function qrBatch(images: { source: string; texts: string[] | null }[]): Batch {
  return collect(
    images.map(({ source, texts }) => {
      if (!texts) return { source, results: ['image' as const] }
      const kinds = texts.map(classifyQr)
      const auth = texts.filter((_, i) => kinds[i] === 'otpauth' || kinds[i] === 'migration')
      if (auth.length) return { source, results: auth.flatMap(linkResults) }
      const reason: Reason = !texts.length ? 'no-qr' : kinds.includes('microsoft-app-only') ? 'microsoft' : 'not-otp'
      return { source, results: [reason] }
    }),
  )
}

const whole = (s: string, min: number, max: number) => (/^\d+$/.test(s.trim()) && +s >= min && +s <= max ? +s : null)

export function secretDraft(text: string, adv: Advanced): AccountDraft | Reason {
  let read
  try {
    read = readSecretText(text)
  } catch {
    return 'secret'
  }
  const base = { issuer: '', name: '', secret: read.secret }
  if (read.kind === 'steam' || read.kind === 'battle') return { kind: read.kind, ...base, ...FIXED_PARAMS[read.kind] }
  const digits = whole(adv.digits, 6, 10)
  if (digits === null) return 'digits'
  const period = whole(adv.period, 1, 3600)
  if (adv.kind === 'totp' && period === null) return 'period'
  const draft: AccountDraft = { kind: adv.kind, ...base, hash: adv.hash, digits, period: period ?? 30 }
  if (adv.kind === 'hotp') {
    const counter = whole(adv.counter, 0, Number.MAX_SAFE_INTEGER)
    if (counter === null) return 'counter'
    draft.counter = counter
  }
  return draft
}

// A link list becomes a batch (empty batch → the first reason); anything else is one secret.
export function typedBatch(text: string, adv: Advanced): Batch | Reason {
  if (!isLink(text)) {
    const d = secretDraft(text, adv)
    return typeof d === 'string' ? d : { drafts: [d], failures: [], capped: false }
  }
  const b = collect(
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => (isLink(tok) ? { source: mask(tok), results: linkResults(tok) } : { source: '•••', results: ['link' as const] })),
  )
  return b.drafts.length ? b : (b.failures[0]?.reason ?? 'link')
}

export function confirmDrafts(drafts: AccountDraft[], names: { issuer: string; name: string }[], group: string): AccountDraft[] | null {
  let g: string | undefined
  try {
    g = normalizeGroup(group)
  } catch {
    return null
  }
  return drafts.map((d, i) => {
    const out = { ...d, issuer: (names[i]?.issuer ?? d.issuer).trim(), name: (names[i]?.name ?? d.name).trim() }
    if (g) out.group = g
    return out
  })
}

const REASONS: Record<Reason, Key> = {
  secret: 'reason.secret',
  digits: 'reason.digits',
  period: 'reason.period',
  counter: 'reason.counter',
  link: 'reason.link',
  damaged: 'reason.damaged',
  'no-qr': 'reason.noQr',
  'not-otp': 'reason.notOtp',
  microsoft: 'reason.microsoft',
  image: 'reason.image',
  unreadable: 'reason.unreadable',
  unsupported: 'reason.unsupported',
  'bad-password': 'import.wrong',
  corrupt: 'reason.corruptEntry',
  'too-expensive': 'reason.damagedBackup',
  'bad-field': 'reason.badField',
  'needs-unencrypted-export': 'reason.unencrypted',
  'manifest-file': 'reason.manifest',
  'too-large': 'reason.tooLarge',
  'needs-password': 'reason.needsPassword',
}

export function reasonText(f: Failure): string {
  const app = f.app ?? ''
  if (f.file && f.reason === 'unsupported') return t('reason.unknownFormat')
  if (f.file && f.reason === 'corrupt') return t(app && app !== 'otpauth links' ? 'reason.damagedBackup' : 'reason.unreadable', { app })
  return t(REASONS[f.reason], { app })
}

// The capture page's status line when the scan produced no account.
export function qrStatus(b: Batch): Key {
  const r = b.failures[0]?.reason
  return r === 'microsoft' ? 'capture.microsoft' : r === 'damaged' ? 'capture.damaged' : r === 'not-otp' ? 'capture.notOtp' : 'capture.select'
}
