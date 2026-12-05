import type { HostUsage } from '../sites/match'
import { hostOf, registrable } from '../sites/domain'
import { serial } from '../vault/session'
import { updateAccounts } from '../vault/store'

const MAX_HOSTS = 500
const MAX_TRUSTED_DOMAINS = 500
const MAX_TRUSTED_ACCOUNTS = 20

export type HostEntry = HostUsage & { at: number }
export type History = { hosts: Record<string, HostEntry>; trust: Record<string, { ids: string[]; at: number }> }

// Session storage only (spec 17.3, 18.4): browsing traces never reach the disk and vanish when the browser quits.
const session = () => chrome.storage.session

export async function readHistory(): Promise<History> {
  const { usage, trust } = await session().get(['usage', 'trust'])
  return { hosts: (usage as History['hosts']) ?? {}, trust: (trust as History['trust']) ?? {} }
}

const newest = <T extends { at: number }>(map: Record<string, T>, max: number): Record<string, T> =>
  Object.fromEntries(Object.entries(map).sort(([, a], [, b]) => b.at - a.at).slice(0, max))

async function bump(hosts: History['hosts'], accountId: string, host: string, kind: 'fill' | 'copy', now: number) {
  const entry = Object.hasOwn(hosts, host) ? hosts[host] : { fills: {}, copies: {}, at: now }
  const field = kind === 'fill' ? 'fills' : 'copies'
  const counts = entry[field]
  const next = { ...entry, [field]: { ...counts, [accountId]: (Object.hasOwn(counts, accountId) ? counts[accountId] : 0) + 1 }, at: now }
  await session().set({ usage: newest({ ...hosts, [host]: next }, MAX_HOSTS) })
}

export const recordUse = (accountId: string, url: string, kind: 'fill' | 'copy', now = Date.now()): Promise<void> =>
  serial(async () => {
    const host = hostOf(url)
    if (host) await bump((await readHistory()).hosts, accountId, host, kind, now)
  })

// Trusting also counts as a fill on that host, so later look-alike checks treat it as known.
export const trustSite = (accountId: string, url: string, now = Date.now()): Promise<void> =>
  serial(async () => {
    const host = hostOf(url)
    const reg = host && registrable(host)
    if (!host || !reg) return
    const { hosts, trust } = await readHistory()
    const ids = [...(Object.hasOwn(trust, reg) ? trust[reg].ids : []).filter((id) => id !== accountId), accountId].slice(-MAX_TRUSTED_ACCOUNTS)
    await session().set({ trust: newest({ ...trust, [reg]: { ids, at: now } }, MAX_TRUSTED_DOMAINS) })
    await bump(hosts, accountId, host, 'fill', now)
  })

export function hostUsage(h: History, url: string): HostUsage {
  const host = hostOf(url)
  const e = host && Object.hasOwn(h.hosts, host) ? h.hosts[host] : null
  return e ? { fills: e.fills, copies: e.copies } : { fills: {}, copies: {} }
}

export const filledHosts = (h: History, accountId: string): string[] =>
  Object.keys(h.hosts).filter((host) => Object.hasOwn(h.hosts[host].fills, accountId))

export const trustedFor = (h: History, accountId: string): string[] =>
  Object.keys(h.trust).filter((reg) => h.trust[reg].ids.includes(accountId))

// lastUsedAt lives in the encrypted vault; it orders chip matches and carries no address.
export const markUsed = (accountId: string, now = Date.now()): Promise<unknown> =>
  updateAccounts((list) => list.map((a) => (a.id === accountId ? { ...a, lastUsedAt: now } : a)))
