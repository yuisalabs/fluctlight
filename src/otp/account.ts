export type OtpKind = 'totp' | 'hotp' | 'steam' | 'battle'
export type OtpHash = 'SHA-1' | 'SHA-256' | 'SHA-512'

export type Account = {
  id: string
  kind: OtpKind
  issuer: string
  name: string
  secret: Uint8Array
  hash: OtpHash
  digits: number
  period: number
  counter?: number
  group?: string
  note: string
  pinned: boolean
  sites: string[]
  createdAt: number
  updatedAt: number
  lastUsedAt?: number
  trashedAt?: number
}

export type AccountDraft = Omit<Account, 'id' | 'createdAt' | 'updatedAt' | 'note' | 'pinned' | 'sites'> &
  Partial<Pick<Account, 'note' | 'pinned' | 'sites'>>

export class OtpInputError extends Error {
  override name = 'OtpInputError'
}

export const FIXED_PARAMS = {
  steam: { hash: 'SHA-1', digits: 6, period: 30 },
  battle: { hash: 'SHA-1', digits: 8, period: 30 },
} as const

export const periodOf = (a: Pick<Account, 'kind' | 'period'>): number =>
  a.kind === 'steam' || a.kind === 'battle' ? FIXED_PARAMS[a.kind].period : a.period
