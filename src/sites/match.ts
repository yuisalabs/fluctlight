import type { Account } from '../otp/account'
import { covers, hostOf, registrable } from './domain'

export type HostUsage = { fills: Record<string, number>; copies: Record<string, number> }

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function baseName(host: string): string | null {
  const reg = registrable(host)
  const label = reg?.split('.')[0]
  return label && label.length >= 3 ? label : null
}

const plain = (s: string) => s.replace(/^\*\./, '')

function boundTo(accounts: Account[], host: string): Account[] {
  const best = (a: Account) => Math.max(0, ...a.sites.map(plain).filter((s) => covers(s, host)).map((s) => s.length))
  const scored = accounts.map((a) => [a, best(a)] as const)
  const top = Math.max(0, ...scored.map(([, n]) => n))
  return top ? scored.filter(([, n]) => n === top).map(([a]) => a) : []
}

const nameHas = (a: Account, base: string) => [a.issuer, a.name].some((n) => squash(n).includes(base))
const serviceInBase = (a: Account, base: string) => {
  const s = squash(a.issuer)
  return s.length >= 3 && base.includes(s)
}

export function sortForSite(list: Account[]): Account[] {
  return [...list].sort(
    (x, y) =>
      Number(y.pinned) - Number(x.pinned) ||
      (y.lastUsedAt ?? 0) - (x.lastUsedAt ?? 0) ||
      x.issuer.localeCompare(y.issuer),
  )
}

export function chipAccounts(accounts: Account[], url: string): { matches: Account[]; others: Account[] | null } {
  const host = hostOf(url)
  if (!host) return { matches: [], others: accounts }
  let matches = boundTo(accounts, host)
  const base = baseName(host)
  if (!matches.length && base) matches = accounts.filter((a) => a.sites.length === 0 && nameHas(a, base))
  matches = sortForSite(matches)
  return { matches, others: matches.length ? null : accounts }
}

const NO_USAGE: HostUsage = { fills: {}, copies: {} }

export function suggestions(accounts: Account[], url: string, usage: HostUsage = NO_USAGE): Account[] {
  const host = hostOf(url)
  if (!host) return []
  const bound = boundTo(accounts, host)
  const open = accounts.filter((a) => a.sites.length === 0 || a.sites.some((s) => covers(plain(s), host)))
  const byCount = (m: Record<string, number>) =>
    open.filter((a) => m[a.id] > 0).sort((x, y) => m[y.id] - m[x.id])
  const base = baseName(host)
  const named = base ? sortForSite(open.filter((a) => nameHas(a, base) || serviceInBase(a, base))) : []
  return [...new Set([...sortForSite(bound), ...byCount(usage.fills), ...named, ...byCount(usage.copies)])]
}

export function chooseAccount(accounts: Account[], url: string, fills: Record<string, number>): Account | null {
  const host = hostOf(url)
  const bound = host ? boundTo(accounts, host) : []
  if (bound.length === 1) return bound[0]
  const ranked = bound.filter((a) => fills[a.id] > 0).sort((x, y) => fills[y.id] - fills[x.id])
  return ranked.length && (ranked.length === 1 || fills[ranked[0].id] > fills[ranked[1].id]) ? ranked[0] : null
}
