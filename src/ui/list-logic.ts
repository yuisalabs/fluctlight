import { filterAccounts } from '../accounts/search'
import type { Account } from '../otp/account'

const DAY = 86_400_000
const TRASH_DAYS = 30
const LOOPBACK = ['localhost', '127.0.0.1']

export const formatCode = (code: string): string =>
  code.length >= 6 && code.length % 2 === 0 ? `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}` : code

export const remaining = (period: number, nowMs: number): number => period - Math.floor((nowMs / 1000) % period)

export const daysLeft = (trashedAt: number, now: number): number => Math.max(0, TRASH_DAYS - Math.floor((now - trashedAt) / DAY))

export type Section = { kind: 'matches' | 'pinned' | 'group' | 'all'; title: string | null; accounts: Account[] }

// Spec 6.1: each account appears once; matches win over pinned, pinned over its group. Stored order inside a section.
export function sections(list: Account[], query: string, suggested: Account[]): Section[] {
  const shown = filterAccounts(list, query)
  const matches = query.trim() ? [] : suggested.filter((a) => shown.includes(a))
  const rest = shown.filter((a) => !matches.includes(a))
  const groups = new Map<string, Account[]>()
  for (const a of rest) if (!a.pinned && a.group) groups.set(a.group, [...(groups.get(a.group) ?? []), a])
  const out: Section[] = [
    { kind: 'matches', title: null, accounts: matches },
    { kind: 'pinned', title: null, accounts: rest.filter((a) => a.pinned) },
    ...[...groups].map(([title, accounts]) => ({ kind: 'group' as const, title, accounts })),
    { kind: 'all', title: null, accounts: rest.filter((a) => !a.pinned && !a.group) },
  ]
  return out.filter((s) => s.accounts.length)
}

// Spec 15.2: exactly the page origin; loopback hosts are allowed over both schemes.
export function accessOrigins(url: string | null): string[] | null {
  let u: URL
  try {
    u = new URL(url ?? '')
  } catch {
    return null
  }
  if (LOOPBACK.includes(u.hostname)) return [`http://${u.hostname}/*`, `https://${u.hostname}/*`]
  return u.protocol === 'https:' ? [`https://${u.hostname}/*`] : null
}
